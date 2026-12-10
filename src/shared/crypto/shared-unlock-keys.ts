import {
  deriveRecipientPublicKey, fromBase64Url, hashSharedUnlockKeyContext, KEY_WRAPPER_SUITE, openAccountPrivateKeyHandle,
  toBase64Url, wipe, type SecretKeyHandle, type SharedUnlockKeyContext,
} from '@palladin/crypto'
import { assertCurrentIdentityProfile } from './identity-kdf'
import { releaseKey } from './key-lifetime'

export interface SharedUnlockKeys {
  readonly masterKey: SecretKeyHandle
  readonly privateKey: SecretKeyHandle
  /** identity-kdf v3 accountKeys: always the active (X-Wing) suite. */
  readonly memberKeySuiteId: string
  /** Member key version committed in the Identity key context. */
  readonly memberKeyVersion: number
}

/**
 * Opens the account private key of an Identity key context with a borrowed Master Key. The
 * descriptor and the operation commitment are independent of the peer envelope; the caller owns
 * the returned handle. Browser/lifecycle authority stays with the caller's synchronous fence.
 */
export async function openSharedUnlockPrivateKey(
  masterKey: SecretKeyHandle,
  descriptor: SharedUnlockKeyContext,
  expectedAccountId: string,
  expectedDigest: string,
  assertCurrent: () => void,
): Promise<SecretKeyHandle> {
  const context = { ...descriptor }
  let privateKey: SecretKeyHandle | null = null
  let ciphertext: Uint8Array | null = null
  let publicKey: Uint8Array | null = null
  let opened = false
  try {
    assertCurrent()
    if (context.accountId !== expectedAccountId) throw new Error('Shared unlock key binding failed')
    assertCurrentIdentityProfile({
      profileId: context.kdfProfileId, securityVersion: context.securityVersion, kdfSalt: context.kdfSalt,
    })
    if (context.minimumSecurityVersion > context.securityVersion) throw new Error('Unsupported shared unlock key context')
    const digest = await hashSharedUnlockKeyContext(context)
    assertCurrent()
    if (digest !== expectedDigest) throw new Error('Shared unlock key commitment failed')
    ciphertext = fromBase64Url(context.encryptedPrivateKey, 4096)
    privateKey = openAccountPrivateKeyHandle(ciphertext, masterKey, 'master-key')
    assertCurrent()
    publicKey = await deriveRecipientPublicKey(KEY_WRAPPER_SUITE.active, privateKey)
    assertCurrent()
    if (toBase64Url(publicKey) !== context.publicKey) throw new Error('Shared unlock member key binding failed')
    assertCurrent()
    opened = true
    return privateKey
  } finally {
    if (ciphertext) wipe(ciphertext)
    if (publicKey) wipe(publicKey)
    if (!opened) releaseKey(privateKey)
  }
}

/** {@link openSharedUnlockPrivateKey} that owns the supplied Master Key on entry, including every failure. */
export async function recoverSharedUnlockKeys(
  masterKey: SecretKeyHandle,
  descriptor: SharedUnlockKeyContext,
  expectedAccountId: string,
  expectedDigest: string,
  assertCurrent: () => void,
): Promise<SharedUnlockKeys> {
  try {
    const privateKey = await openSharedUnlockPrivateKey(masterKey, descriptor, expectedAccountId, expectedDigest, assertCurrent)
    // identity-kdf v3 accountKeys: always the active (X-Wing) suite.
    return { masterKey, privateKey, memberKeySuiteId: KEY_WRAPPER_SUITE.active, memberKeyVersion: descriptor.memberKeyVersion }
  } catch (error) {
    releaseKey(masterKey)
    throw error
  }
}
