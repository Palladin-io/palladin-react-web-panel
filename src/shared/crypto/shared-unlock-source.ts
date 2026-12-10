import {
  constantTimeEqual, createSharedUnlockSourceOffer, deriveRecipientPublicKey, KEY_WRAPPER_SUITE, wipe,
  type SecretKeyHandle, type SharedUnlockTransportPolicy,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'
import type { SharedUnlockOperationMaterial } from './shared-unlock-receiver'
import { openSharedUnlockPrivateKey } from './shared-unlock-keys'

/** Encapsulates once to the recipient key received over the verified browser route.
 * Own verified MK/private key handles are borrowed only for seal; the recovered key is owned here. */
export async function createSharedUnlockSourceCrypto(verifiedRecipient: { publicKey: string; proofPublicKey: string },
  assertCurrent: () => void, transportPolicy: SharedUnlockTransportPolicy = {}) {
  const recipient = { ...verifiedRecipient }
  const policy = { allowHttpOrigins: transportPolicy.allowHttpOrigins?.slice() ?? [] }
  const offer = await createSharedUnlockSourceOffer({ recipientPublicKey: recipient.publicKey, assertCurrent, transportPolicy: policy })
  let closed = false
  let sealed = false
  const check = () => { if (closed) throw new Error('Shared unlock source disposed'); assertCurrent() }
  try { check() } catch (error) { offer.dispose(); throw error }
  return {
    recipientPublicKey: offer.recipientPublicKey,
    kemCiphertext: offer.kemCiphertext,
    async seal(operation: SharedUnlockOperationMaterial, masterKey: SecretKeyHandle, ownPrivateKey: SecretKeyHandle) {
      check()
      if (sealed) throw new Error('Shared unlock source already used')
      sealed = true
      const current = { ...operation, context: { ...operation.context }, keyContext: { ...operation.keyContext } }
      if (current.recipientPublicKey !== offer.recipientPublicKey || current.kemCiphertext !== offer.kemCiphertext
        || current.recipientProofPublicKey !== recipient.proofPublicKey) throw new Error('Shared unlock participant binding failed')
      // bind rejects an Identity transcript hash that differs from our own transcript.
      const participant = offer.bind(current.context, current.transcriptHash)
      let privateKey: SecretKeyHandle | null = null
      let recovered: Uint8Array | null = null
      let own: Uint8Array | null = null
      let masterKeyBytes: Uint8Array | null = null
      try {
        privateKey = await openSharedUnlockPrivateKey(masterKey, current.keyContext,
          current.context.accountId, current.context.keyContextDigest, check)
        check()
        recovered = await deriveRecipientPublicKey(KEY_WRAPPER_SUITE.active, privateKey)
        own = await deriveRecipientPublicKey(KEY_WRAPPER_SUITE.active, ownPrivateKey)
        check()
        if (!constantTimeEqual(recovered, own)) throw new Error('Shared unlock own member key differs')
        // Transitional: the shared-unlock participant seals Master Key bytes until it takes a handle.
        masterKeyBytes = masterKey.exportBytes()
        const envelope = await participant.seal(masterKeyBytes)
        check()
        return envelope
      } finally {
        releaseKey(privateKey)
        if (recovered) wipe(recovered)
        if (own) wipe(own)
        if (masterKeyBytes) wipe(masterKeyBytes)
        participant.dispose()
      }
    },
    dispose() { closed = true; offer.dispose() },
  }
}
