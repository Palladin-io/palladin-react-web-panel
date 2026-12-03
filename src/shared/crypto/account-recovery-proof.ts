import { openAccountRecoveryChallengeV2 } from '@palladin/crypto'
import { KEY_WRAPPER_SUITE, type RecipientPrivateKey } from './key-wrapper'
import { encodeBase64Url } from './vault-v2-bytes'
import { wipe } from './sodium'

/**
 * Opens the identity-kdf v3 recovery challenge with the account's X-Wing Member
 * private key. `sessionUserId` must come from the authenticated session so the
 * server cannot bind another identity.
 */
export async function createAccountRecoveryProof(
  sealedChallenge: string,
  sessionUserId: string,
  memberKey: RecipientPrivateKey,
): Promise<string> {
  if (memberKey.keySuiteId !== KEY_WRAPPER_SUITE.active) throw new Error('Unsupported Member key suite')
  const proof = await openAccountRecoveryChallengeV2(sealedChallenge, sessionUserId, memberKey.privateKey)
  try {
    return encodeBase64Url(proof)
  } finally {
    wipe(proof)
  }
}
