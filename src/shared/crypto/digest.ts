import { encodeBase64Url, encodeHex, sha256Digest } from '@palladin/crypto'

export function sha256Base64Url(bytes: Uint8Array): string {
  return encodeBase64Url(sha256Digest(bytes))
}

export function sha256Hex(bytes: Uint8Array): string {
  return encodeHex(sha256Digest(bytes))
}
