import {
  buildApproverKeySetChange, concatBytes, constantTimeEqual, openOwnApproverKeys, RECIPIENT_KEY_KIND, recipientFingerprint,
  toBase64Url, createVaultProtocolPayload, deriveRecipientPublicKey, openMemberVaultKeyHandle,
  openVaultDerivedKey, deriveSigningPublicKey, generateRecipientKeyPairHandle,
  generateSigningKeyPairHandle, importMasterKeyFromDeviceEnvelope, KEY_WRAPPER_SUITE, SIGNATURE_SUITE, type SecretKeyHandle,
} from '@palladin/crypto'

// Test-only key material for vendored contract fixtures; caller-chosen nonces and seeds come from the
// core's test build in @palladin/crypto-testing, never from production code.
import { x25519SeedKeyPair } from '@palladin/crypto-testing'

export { aeadXChaChaSealWithNonce as xchacha20Poly1305Encrypt } from '@palladin/crypto-testing'
export { x25519SeedKeyPair }

export interface TestKeyPair {
  publicKey: Uint8Array
  privateKey: Uint8Array
}

/** libsodium `crypto_sign_seed_keypair` layout: the private key is `seed || publicKey`. */
export async function ed25519SeedKeyPair(seed: Uint8Array): Promise<TestKeyPair> {
  const publicKey = await deriveSigningPublicKey(SIGNATURE_SUITE.ed25519, seed)
  return { publicKey, privateKey: concatBytes(seed, publicKey) }
}

/** A Master Key handle for fixtures; the core's only byte import of a Master Key (device envelope). */
export function masterKeyHandle(bytes: Uint8Array): SecretKeyHandle {
  return importMasterKeyFromDeviceEnvelope(new Uint8Array(bytes))
}

/** Whether `handle` holds the Master Key `bytes`, compared in constant time inside the core. */
export function holdsMasterKey(handle: SecretKeyHandle | null | undefined, bytes: Uint8Array): boolean {
  if (!handle) return false
  const expected = masterKeyHandle(bytes)
  try { return handle.matches(expected) } finally { expected.free() }
}

/** Whether `handle` is the private key of `publicKey`, recomputed by the core. */
export async function holdsPrivateKeyOf(
  handle: SecretKeyHandle | null | undefined, publicKey: Uint8Array, keySuiteId: string = KEY_WRAPPER_SUITE.active,
): Promise<boolean> {
  return handle ? constantTimeEqual(await deriveRecipientPublicKey(keySuiteId, handle), publicKey) : false
}

/** A fresh Member private key handle with its public key. */
export const memberKeyPair = generateRecipientKeyPairHandle

/** A fresh signing private key handle, for tests that only need a key of that kind. */
export async function signingKeyHandle(): Promise<SecretKeyHandle> {
  return (await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519MlDsa65)).privateKey
}

/** A legacy X25519 recipient key pair from the core's test build (bytes of that build only). */
export function x25519KeyPair(): TestKeyPair {
  return x25519SeedKeyPair(crypto.getRandomValues(new Uint8Array(32)))
}

/** The Vault key, VDK and Vault Agent Message key of a Vault the core creates for `scope`, as handles. */
export async function createdVaultKeys(scope: { organizationId: string; vaultId: string }) {
  const member = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
  const created = await createVaultProtocolPayload({
    ...scope, memberId: '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e', memberKeyVersion: 1, memberKey,
    metadata: { schema: 'palladin.member-vault-metadata.v1', name: 'Fixture', description: null, icon: null, color: null, grantMode: 'granular' },
  })
  const vaultKey = await openMemberVaultKeyHandle(created.creatorVaultKey, memberKey)
  const expected = { ...scope, keyVersion: 1 }
  const message = created.vaultPrivateKeys.find((envelope) => envelope.descriptor.purpose === 3)!
  return {
    created,
    /** The creator's Member key authority; it stays alive for tests that reopen the Vault key. */
    member: memberKey,
    vaultKey,
    vdk: openVaultDerivedKey(created.discoveryKey, vaultKey, expected, 'vault-discovery-key'),
    agentMessagePrivateKey: openVaultDerivedKey(message, vaultKey, expected, 'vault-agent-message-private-key'),
  }
}

/** A bootstrapped approver key set opened by its only approver: handles of the approver key kinds. */
export async function openedApproverKeys(organizationId: string) {
  const memberId = '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f'
  const self = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: self.keySuiteId, privateKey: self.privateKey }
  const approver = {
    memberId, memberKeyVersion: 1, memberPublicKey: toBase64Url(self.publicKey), memberKeySuiteId: self.keySuiteId, hasWrap: false,
    memberKeyFingerprint: recipientFingerprint({ keySuiteId: self.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: self.publicKey }),
  }
  const { manifest, wraps } = await buildApproverKeySetChange({
    kind: 'bootstrap', organizationId, memberId, memberKey,
    challenge: { issuedAt: '2026-12-01T08:00:00Z', approverSetRevision: '1', approvers: [approver] },
  })
  try {
    return await openOwnApproverKeys(manifest, wraps, { organizationId, memberId, memberKeyVersion: 1, memberKey })
  } finally { self.privateKey.free() }
}

let vaultKeySource: Promise<() => Promise<SecretKeyHandle>> | undefined

/** A fresh handle of one core-created Vault key per call, for mocks of code that frees what it opens. */
export async function freshVaultKey(): Promise<SecretKeyHandle> {
  vaultKeySource ??= createdVaultKeys({ organizationId: '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c', vaultId: '7d7d7d7d-7d7d-4d7d-8d7d-7d7d7d7d7d7d' })
    .then((keys) => () => openMemberVaultKeyHandle(keys.created.creatorVaultKey, keys.member))
  return (await vaultKeySource)()
}

/** Whether a handle has been freed (a freed handle no longer answers its kind). */
export function isFreed(handle: SecretKeyHandle): boolean {
  try { void handle.kind; return false } catch { return true }
}

/** A distinct core key handle for store lifetime tests that never use the key cryptographically. */
export function testKey(fill: number): SecretKeyHandle {
  return masterKeyHandle(new Uint8Array(32).fill(fill))
}
