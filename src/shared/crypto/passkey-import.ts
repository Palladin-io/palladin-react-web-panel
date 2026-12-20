import { fromBase64Url, normalizePasskeyPrivateKey, PasskeyError, wipe, type PasskeyContentV1 } from '@palladin/crypto'

/** Why an imported passkey cannot be kept; the preview names it next to the passkey. */
export type PasskeySkipReason = 'passkeyAlgorithm' | 'passkeyCounter' | 'passkeyInvalid'

export type ImportedPasskeyKey = Pick<PasskeyContentV1, 'algorithm' | 'privateKey'>

/** The key to store for an imported base64url PKCS#8 private key, as the core accepts it. */
export function importPasskeyPrivateKey(encoded: string): ImportedPasskeyKey | PasskeySkipReason {
  let bytes: Uint8Array
  try {
    bytes = fromBase64Url(encoded)
  } catch {
    return 'passkeyInvalid'
  }
  try {
    return normalizePasskeyPrivateKey(bytes)
  } catch (error) {
    if (error instanceof PasskeyError && error.code === 'unsupported-algorithm') return 'passkeyAlgorithm'
    return 'passkeyInvalid'
  } finally {
    wipe(bytes)
  }
}
