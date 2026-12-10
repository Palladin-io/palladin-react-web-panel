import { useMutation, useQueryClient } from '@tanstack/react-query'
import { HTTPError } from 'ky'
import {
  decodeBase64Url, deriveRecoveryKeyHandle, encodeBase64Url, openAccountPrivateKeyHandle, wipe, type SecretKeyHandle,
} from '@palladin/crypto'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import { assertCurrentIdentityProfile } from '../../shared/crypto/identity-kdf'
import { createAccountRecoveryProof } from '../../shared/crypto/account-recovery-proof'
import {
  ACCOUNT_QUERY_KEY,
  getAccount,
  issueRecoveryChallenge,
  memberKeySuiteOf,
  recoverAccount,
  type AccountResponse,
  type RecoverAccountPayload,
} from '../../shared/api/account-api'
import {
  createAccountSecurityMaterial,
  wipeAccountSecurityMaterial,
  type AccountSecurityMaterial,
} from '../../shared/crypto/account-security'
import {
  emergencyKitMaterial,
  forgetDeviceSecretKey,
  loadDeviceSecretKey,
  storeDeviceSecretKey,
  type EmergencyKitMaterial,
} from '../../shared/crypto/secret-key'
import { hasApiErrorKey } from '../../shared/api/error-response'
import { generateRecoveryMnemonic, joinMnemonic } from '../../shared/lib/mnemonic'
import { captureClientSessionGeneration, clientSessionGenerationMatches, useAuthStore } from '../auth'

export class InvalidRecoveryKeyError extends Error {
  constructor() {
    super('Invalid recovery key')
    this.name = 'InvalidRecoveryKeyError'
  }
}

export class RecoveryProofInvalidError extends Error {
  constructor() {
    super('Recovery proof rejected')
    this.name = 'RecoveryProofInvalidError'
  }
}

export interface RecoverInput {
  recoveryMnemonic: string[]
  newPassword: string
}

export interface RecoverResult {
  recoveryMnemonic: string[]
  kit: EmergencyKitMaterial
}

async function submitRecovery(payload: RecoverAccountPayload): Promise<void> {
  try {
    await recoverAccount(payload)
  } catch (error) {
    if (await hasApiErrorKey(error, 'errors.backend.recovery-proof-invalid')) {
      throw new RecoveryProofInvalidError()
    }
    throw error
  }
}

/** Identity answered and refused, so the recovery did not commit. */
function isRejected(error: unknown): boolean {
  return error instanceof RecoveryProofInvalidError
    || (error instanceof HTTPError && error.response.status < 500)
}

async function loadPreviousSecretKey(accountId: string): Promise<Uint8Array | null> {
  try {
    return await loadDeviceSecretKey(accountId)
  } catch {
    return null
  }
}

async function restorePreviousSecretKey(accountId: string, previous: Uint8Array | null, generation: number): Promise<void> {
  // A sign-out since the recovery started has already deleted the device wrapper; never re-create it.
  if (!clientSessionGenerationMatches(generation)) return
  try {
    if (previous) await storeDeviceSecretKey(accountId, previous)
    else await forgetDeviceSecretKey(accountId)
  } catch {
    // The Emergency Kit still holds the previous Secret Key.
  }
}

/**
 * identity-kdf v3 `recovery`: the Member key stays, everything derived from the
 * password changes — a new Secret Key, KDF salt and recovery phrase. The new
 * Secret Key is stored on this browser before the irreversible commit, so a
 * lost response never loses it; an explicit refusal restores the previous one.
 */
async function recoverWithNewSecretKey(
  account: AccountResponse,
  sessionUserId: string,
  generation: number,
  privateKey: SecretKeyHandle,
  newPassword: string,
  newRecoveryMnemonic: string[],
): Promise<EmergencyKitMaterial> {
  if (!account.kdf) throw new Error('Account is missing recovery material')
  let material: AccountSecurityMaterial | null = null
  let previous: Uint8Array | null = null
  try {
    material = await createAccountSecurityMaterial({
      accountId: account.userId,
      password: newPassword,
      recoveryPhrase: joinMnemonic(newRecoveryMnemonic),
      memberPrivateKey: privateKey,
    })
    const challenge = await issueRecoveryChallenge()
    if (challenge.version !== undefined && challenge.version !== 2) throw new RecoveryProofInvalidError()
    const recoveryProof = await createAccountRecoveryProof(
      challenge.sealedChallenge, sessionUserId, { keySuiteId: memberKeySuiteOf(account), privateKey },
    )
    previous = await loadPreviousSecretKey(account.userId)
    if (!clientSessionGenerationMatches(generation)) throw new Error('Recovery session ended')
    await storeDeviceSecretKey(account.userId, material.secretKey)
    try {
      await submitRecovery({
        securityVersion: material.securityVersion,
        kdfProfileId: material.kdfProfileId,
        baseCredentialRevision: account.kdf.credentialRevision,
        basePrivateKeyWrapRevision: account.kdf.privateKeyWrapRevision,
        newKdfSalt: material.kdfSalt,
        newEncryptedPrivateKey: material.encryptedPrivateKey,
        newRecoverySalt: material.recoverySalt,
        newEncryptedPrivateKeyByRecovery: material.encryptedPrivateKeyByRecovery,
        newAuthCredential: encodeBase64Url(material.authCredential),
        recoveryProof,
      })
    } catch (error) {
      if (isRejected(error)) await restorePreviousSecretKey(account.userId, previous, generation)
      throw error
    }
    return emergencyKitMaterial(account.userId, account.email, material.secretKey)
  } finally {
    wipeAccountSecurityMaterial(material)
    if (previous) wipe(previous)
  }
}

export function useRecover() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ recoveryMnemonic, newPassword }: RecoverInput): Promise<RecoverResult> => {
      const generation = captureClientSessionGeneration()
      const sessionUserId = useAuthStore.getState().userId
      if (!sessionUserId) throw new Error('Recovery requires an authenticated session')
      const account = await getAccount()
      if (!account.recoverySalt || !account.encryptedPrivateKeyByRecovery || !account.kdf) {
        throw new Error('Account is missing recovery material')
      }
      assertCurrentIdentityProfile(account.kdf)

      const newRecoveryMnemonic = generateRecoveryMnemonic()
      let recoverySalt: Uint8Array | null = null
      let recoveryKey: SecretKeyHandle | null = null
      let privateKey: SecretKeyHandle | null = null
      let encryptedPrivateKeyByRecovery: Uint8Array | null = null
      try {
        recoverySalt = decodeBase64Url(account.recoverySalt, 64)
        recoveryKey = await deriveRecoveryKeyHandle(joinMnemonic(recoveryMnemonic), recoverySalt)
        try {
          encryptedPrivateKeyByRecovery = decodeBase64Url(account.encryptedPrivateKeyByRecovery, 4096)
          privateKey = openAccountPrivateKeyHandle(encryptedPrivateKeyByRecovery, recoveryKey, 'recovery-key')
        } catch {
          throw new InvalidRecoveryKeyError()
        }
        const kit = await recoverWithNewSecretKey(account, sessionUserId, generation, privateKey, newPassword, newRecoveryMnemonic)
        return { recoveryMnemonic: newRecoveryMnemonic, kit }
      } finally {
        if (recoverySalt) wipe(recoverySalt)
        releaseKey(recoveryKey)
        if (encryptedPrivateKeyByRecovery) wipe(encryptedPrivateKeyByRecovery)
        releaseKey(privateKey)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ACCOUNT_QUERY_KEY })
    },
  })
}
