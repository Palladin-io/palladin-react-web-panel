import { createCipheriv, createHash } from 'node:crypto'
import { concatBytes, deriveSigningPublicKey, getCryptoProvider, SecretKeyHandle, SIGNATURE_SUITE } from '@palladin/crypto'

// Test-only key material for vendored contract fixtures; production code never uses these helpers.

export interface TestKeyPair {
  publicKey: Uint8Array
  privateKey: Uint8Array
}

/** libsodium `crypto_sign_seed_keypair`: the private key is `seed || publicKey`. */
export async function ed25519SeedKeyPair(seed: Uint8Array): Promise<TestKeyPair> {
  const publicKey = await deriveSigningPublicKey(SIGNATURE_SUITE.ed25519, seed)
  return { publicKey, privateKey: concatBytes(seed, publicKey) }
}

export function ed25519KeyPair(): Promise<TestKeyPair> {
  return ed25519SeedKeyPair(getCryptoProvider().randomBytes(32))
}

/** libsodium `crypto_box_seed_keypair`: the private key is the first half of SHA-512(seed). */
export function x25519SeedKeyPair(seed: Uint8Array): TestKeyPair {
  const privateKey = new Uint8Array(createHash('sha512').update(seed).digest().subarray(0, 32))
  return { publicKey: getCryptoProvider().scalarMultBase(privateKey), privateKey }
}

export function x25519KeyPair(): TestKeyPair {
  return getCryptoProvider().boxKeypair()
}

const SIGMA = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]

/** HChaCha20 from the Node ChaCha20 keystream: remove the feed-forward of words 0-3 and 12-15. */
function hchacha20(key: Uint8Array, nonce16: Uint8Array): Uint8Array {
  const cipher = createCipheriv('chacha20', key, nonce16)
  const block = new Uint8Array(cipher.update(new Uint8Array(64)))
  const words = new DataView(block.buffer)
  const input = new DataView(nonce16.buffer, nonce16.byteOffset, 16)
  const out = new Uint8Array(32)
  const view = new DataView(out.buffer)
  for (let index = 0; index < 4; index += 1) {
    view.setUint32(index * 4, (words.getUint32(index * 4, true) - SIGMA[index]) >>> 0, true)
    view.setUint32(16 + index * 4, (words.getUint32(48 + index * 4, true) - input.getUint32(index * 4, true)) >>> 0, true)
  }
  return out
}

/** XChaCha20-Poly1305 (IETF) with a caller-chosen nonce, to re-create contract fixture payloads. */
export function xchacha20Poly1305Encrypt(message: Uint8Array, aad: Uint8Array, nonce: Uint8Array, key: Uint8Array): Uint8Array {
  const subkey = hchacha20(key, nonce.subarray(0, 16))
  const cipher = createCipheriv('chacha20-poly1305', subkey, concatBytes(new Uint8Array(4), nonce.subarray(16, 24)), { authTagLength: 16 })
  cipher.setAAD(aad, { plaintextLength: message.length })
  return concatBytes(new Uint8Array(cipher.update(message)), new Uint8Array(cipher.final()), new Uint8Array(cipher.getAuthTag()))
}

/** Key material for assertions: a core handle's bytes (transitional export) or the bytes themselves. */
export function keyBytes(key: Uint8Array | SecretKeyHandle | null | undefined): Uint8Array | null {
  if (!key) return null
  return key instanceof SecretKeyHandle ? key.exportBytes() : key
}

export function handleOf(kind: string, bytes: Uint8Array): SecretKeyHandle {
  return SecretKeyHandle.importBytes(kind, new Uint8Array(bytes))
}
