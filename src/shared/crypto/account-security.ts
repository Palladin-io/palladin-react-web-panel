import {
  deriveIdentityV2Keys, deriveRecoveryKeyHandle, encodeBase64Url, generateRecipientKeyPairHandle, randomBytes,
  RECOVERY_KEY_SALT_BYTES, sealAccountPrivateKey, wipe, type SecretKeyHandle,
} from '@palladin/crypto'
import { CURRENT_IDENTITY_PROFILE, IDENTITY_KDF_SALT_BYTES } from './identity-kdf'
import { releaseKey } from './key-lifetime'
import { generateSecretKey } from './secret-key'

/**
 * Identity v2 material for a new password: a fresh Secret Key and salts, the
 * v2 MK/AuthCredential and both wraps of the Member private key. Secrets stay
 * in memory; the caller owns `secretKey`, the `masterKey` handle and
 * `authCredential` and must call `wipeAccountSecurityMaterial`.
 */
export interface AccountSecurityMaterial {
  secretKey: Uint8Array
  masterKey: SecretKeyHandle
  authCredential: Uint8Array
  securityVersion: number
  kdfProfileId: string
  kdfSalt: string
  recoverySalt: string
  encryptedPrivateKey: string
  encryptedPrivateKeyByRecovery: string
}

export async function createAccountSecurityMaterial(input: {
  accountId: string
  password: string
  recoveryPhrase: string
  memberPrivateKey: SecretKeyHandle
}): Promise<AccountSecurityMaterial> {
  const secretKey = await generateSecretKey()
  const kdfSalt = await randomBytes(IDENTITY_KDF_SALT_BYTES)
  const recoverySalt = await randomBytes(RECOVERY_KEY_SALT_BYTES)
  let recoveryKey: SecretKeyHandle | undefined
  let identity: Awaited<ReturnType<typeof deriveIdentityV2Keys>> | undefined
  let wrapped: Uint8Array | undefined
  let wrappedByRecovery: Uint8Array | undefined
  let completed = false
  try {
    identity = await deriveIdentityV2Keys(input.password, secretKey, input.accountId, kdfSalt)
    recoveryKey = await deriveRecoveryKeyHandle(input.recoveryPhrase, recoverySalt)
    wrapped = sealAccountPrivateKey(input.memberPrivateKey, identity.masterKey, 'master-key')
    wrappedByRecovery = sealAccountPrivateKey(input.memberPrivateKey, recoveryKey, 'recovery-key')
    const material = {
      secretKey,
      masterKey: identity.masterKey,
      authCredential: identity.authCredential,
      securityVersion: CURRENT_IDENTITY_PROFILE.securityVersion,
      kdfProfileId: CURRENT_IDENTITY_PROFILE.id,
      kdfSalt: encodeBase64Url(kdfSalt),
      recoverySalt: encodeBase64Url(recoverySalt),
      encryptedPrivateKey: encodeBase64Url(wrapped),
      encryptedPrivateKeyByRecovery: encodeBase64Url(wrappedByRecovery),
    }
    completed = true
    return material
  } finally {
    wipe(kdfSalt)
    wipe(recoverySalt)
    releaseKey(recoveryKey)
    if (wrapped) wipe(wrapped)
    if (wrappedByRecovery) wipe(wrappedByRecovery)
    if (!completed) {
      wipe(secretKey)
      if (identity) { releaseKey(identity.masterKey); wipe(identity.authCredential) }
    }
  }
}

/** Wipes the material's secrets and frees its Master Key unless the auth store has taken ownership of it. */
export function wipeAccountSecurityMaterial(
  material: AccountSecurityMaterial | null | undefined,
  { masterKeyHandedOff = false }: { masterKeyHandedOff?: boolean } = {},
): void {
  if (!material) return
  wipe(material.secretKey)
  wipe(material.authCredential)
  if (!masterKeyHandedOff) releaseKey(material.masterKey)
}

/** New Member encryption key pair in the active key-wrapper suite; the private key stays in the core. */
export function generateMemberKeyPair(): ReturnType<typeof generateRecipientKeyPairHandle> {
  return generateRecipientKeyPairHandle()
}
