import { concatBytes, deriveSigningPublicKey, getCryptoProvider, SecretKeyHandle, SIGNATURE_SUITE } from '@palladin/crypto'

// Test-only key material for vendored contract fixtures; caller-chosen nonces and seeds come from the
// core's test build in @palladin/crypto-testing, never from production code.
export { aeadXChaChaSealWithNonce as xchacha20Poly1305Encrypt, x25519SeedKeyPair } from '@palladin/crypto-testing'

export interface TestKeyPair {
  publicKey: Uint8Array
  privateKey: Uint8Array
}

/** libsodium `crypto_sign_seed_keypair` layout: the private key is `seed || publicKey`. */
export async function ed25519SeedKeyPair(seed: Uint8Array): Promise<TestKeyPair> {
  const publicKey = await deriveSigningPublicKey(SIGNATURE_SUITE.ed25519, seed)
  return { publicKey, privateKey: concatBytes(seed, publicKey) }
}

export function ed25519KeyPair(): Promise<TestKeyPair> {
  return ed25519SeedKeyPair(getCryptoProvider().randomBytes(32))
}

export function x25519KeyPair(): TestKeyPair {
  return getCryptoProvider().boxKeypair()
}

/** Key material for assertions: a core handle's bytes (transitional export) or the bytes themselves. */
export function keyBytes(key: Uint8Array | SecretKeyHandle | null | undefined): Uint8Array | null {
  if (!key) return null
  return key instanceof SecretKeyHandle ? key.exportBytes() : key
}

export function handleOf(kind: string, bytes: Uint8Array): SecretKeyHandle {
  return SecretKeyHandle.importBytes(kind, new Uint8Array(bytes))
}
