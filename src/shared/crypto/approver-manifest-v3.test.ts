import {
  SecretKeyHandle, getCryptoProvider, generateRecipientKeyPair, pinSigningKey, SIGNATURE_SUITE,
  type RecipientKeyPair, RECIPIENT_KEY_KIND, recipientFingerprint, decodeBase64Url, encodeBase64Url,
  signVaultObject, type CanonicalJson,
} from '@palladin/crypto'
import { ed25519SeedKeyPair, keyBytes } from '../../test/test-keys'
import { beforeAll, describe, expect, it } from 'vitest'
import fixture from './fixtures/client-signing-keys-v1/fixture.json'
import {
  AgentSubmissionCryptoError,
  APPROVER_MANIFEST_SCHEMA_V2,
  buildApproverKeySetChange,
  openOwnApproverKeys,
  verifyApproverManifestChain,
  type ApproverRecipient,
  type OpenedApproverKeys,
  type OrganizationApproverManifest,
  type PinnedApproverManifest,
} from './agent-submission'

const HYBRID = SIGNATURE_SUITE.ed25519MlDsa65
const organizationId = fixture.scope.organizationId
const memberId = '1c1c1c1c-1c1c-4c1c-8c1c-1c1c1c1c1c1c'
type ChainVector = { name: string; pin: PinnedApproverManifest; manifests: OrganizationApproverManifest[] }
const approverVectors = (vectors: readonly { kind: string }[]) =>
  vectors.filter((vector) => vector.kind === 'approverChain') as unknown as (ChainVector & { expectedError?: string })[]

// Contract error code -> the value-free codes of this client's approver verifier.
const EXPECTED_CODES: Record<string, string[]> = {
  'legacy-format-rejected': ['manifest-legacy-rejected'],
  'unsupported-suite': ['unsupported-version'],
  'suite-mismatch': ['unsupported-version'],
  'malformed-object': ['missing-field', 'unknown-field', 'manifest-continuity-invalid'],
  'malformed-publication': ['invalid-field'],
  'malformed-signature': ['invalid-field'],
  'signer-mismatch': ['manifest-fingerprint-mismatch', 'manifest-signature-invalid'],
  'continuity-invalid': ['manifest-continuity-invalid'],
  'continuity-missing': ['manifest-key-version-skip'],
  'reintroduction-required': ['manifest-reintroduction-required'],
  'rollback-revision': ['manifest-rollback'],
  'key-reuse': ['manifest-key-reuse'],
  'verification-failed': ['manifest-signature-invalid'],
}

async function failureCode(promise: Promise<unknown>): Promise<string | null> {
  const error = await promise.then(() => null, (caught: unknown) => caught)
  if (error === null) return null
  expect(error).toBeInstanceOf(AgentSubmissionCryptoError)
  return (error as AgentSubmissionCryptoError).code
}

let self: RecipientKeyPair

beforeAll(async () => {
  self = await generateRecipientKeyPair()
})

const authority = () => ({
  organizationId, memberId, memberKeyVersion: 1, memberKey: { keySuiteId: self.keySuiteId, privateKey: self.privateKey },
})

function approver(): ApproverRecipient {
  return {
    memberId, memberKeyVersion: 1,
    memberKeyFingerprint: recipientFingerprint({ keySuiteId: self.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: self.publicKey }),
    memberPublicKey: encodeBase64Url(self.publicKey), memberKeySuiteId: self.keySuiteId, hasWrap: true,
  }
}

/** A v2 key set as approvers published it before client-signing-keys v1: X-Wing message key, Ed25519 signing key. */
async function frozenV2KeySet(): Promise<{ manifest: OrganizationApproverManifest; keys: OpenedApproverKeys }> {
  const message = await generateRecipientKeyPair()
  const seed = getCryptoProvider().randomBytes(32)
  const signing = await ed25519SeedKeyPair(seed)
  const signingPublicKey = encodeBase64Url(signing.publicKey)
  const unsigned = {
    schema: APPROVER_MANIFEST_SCHEMA_V2, contractVersion: 1, protocolVersion: 2, organizationId, keyVersion: 1,
    manifestRevision: '4', approverSetRevision: '3', approverSetDigest: encodeBase64Url(new Uint8Array(32).fill(1)),
    messagePublicKey: encodeBase64Url(message.publicKey),
    messageKeyFingerprint: recipientFingerprint({ keySuiteId: message.keySuiteId, keyKind: RECIPIENT_KEY_KIND.organizationApproverMessage, publicKey: message.publicKey }),
    messageKeySuiteId: message.keySuiteId,
    signingPublicKey,
    signingKeyFingerprint: pinSigningKey({ signatureSuiteId: 'palladin-ed25519-v1', keyKind: 7, keyVersion: 1, publicKey: signingPublicKey }).fingerprint,
    issuedAt: '2026-12-01T08:00:00Z',
  }
  const manifest = {
    ...unsigned,
    signature: await signVaultObject('PLDNSUB1SIG:APPROVER-MANIFEST:', unsigned as CanonicalJson, signing.privateKey),
  }
  signing.privateKey.fill(0)
  return {
    manifest,
    keys: {
      keyVersion: 1, manifest, messagePublicKey: message.publicKey, messagePrivateKey: SecretKeyHandle.importBytes('approver-message-private-key', message.privateKey),
      messageKeyFingerprint: manifest.messageKeyFingerprint, messageKeySuiteId: message.keySuiteId, signingSecret: SecretKeyHandle.importBytes('signing-private-key', seed),
    },
  }
}

describe('approver manifest v3 (client-signing-keys v1 vectors)', () => {
  it.each(approverVectors(fixture.vectors).map((vector) => [vector.name, vector] as const))(
    'accepts %s', async (_name, vector) => {
      const pinned = await verifyApproverManifestChain(vector.manifests, organizationId, vector.pin)
      expect(pinned?.manifestRevision).toBe(vector.manifests.at(-1)!.manifestRevision)
    })

  it.each(approverVectors(fixture.negative).map((vector) => [vector.name, vector] as const))(
    'rejects %s', async (_name, vector) => {
      const code = await failureCode(verifyApproverManifestChain(vector.manifests, organizationId, vector.pin))
      expect(EXPECTED_CODES[vector.expectedError!]).toContain(code)
    })
})

describe('approver key set v3', () => {
  it('rotates a v2 Ed25519 key set to v3 with continuity by the Ed25519 key, then refuses the frozen schema', async () => {
    const { manifest: v2, keys } = await frozenV2KeySet()
    const rotated = await buildApproverKeySetChange({
      kind: 'rotate', organizationId, memberId, memberKey: authority().memberKey, currentManifest: v2, currentKeys: keys,
      challenge: { issuedAt: '2026-12-08T08:00:00Z', approverSetRevision: '4', approvers: [approver()] },
    })
    expect(rotated.manifest).toMatchObject({
      schema: 'palladin.organization-approver-manifest.v3', keyVersion: 2, manifestRevision: '5',
      signingKeySuiteId: HYBRID, signatureSuiteId: HYBRID,
      previousSigningKeyFingerprint: v2.signingKeyFingerprint, previousSigningKeySuiteId: SIGNATURE_SUITE.ed25519,
    })
    expect(decodeBase64Url(rotated.manifest.continuitySignature!)).toHaveLength(64)
    expect(decodeBase64Url(rotated.manifest.signature)).toHaveLength(3373)
    expect(rotated.wraps.map((wrap) => wrap.descriptor.purpose).sort()).toEqual([10, 8].sort())

    const pinned = await verifyApproverManifestChain([v2, rotated.manifest], organizationId)
    expect(pinned).toMatchObject({ signatureSuiteId: HYBRID, keyVersion: 2 })
    // After a v3 manifest is pinned, a frozen v1/v2 manifest is never accepted again (no downgrade).
    const frozenAgain = { ...v2, manifestRevision: '6' }
    expect(await failureCode(verifyApproverManifestChain([frozenAgain], organizationId, pinned))).toBe('manifest-legacy-rejected')

    // The purpose 10 root opens and reproduces the v3 signing key; it is the secret kept for the next change.
    const opened = await openOwnApproverKeys(rotated.manifest, rotated.wraps, authority())
    expect(keyBytes(opened.signingSecret)).toHaveLength(32)
    const rotatedAgain = await buildApproverKeySetChange({
      kind: 'rotate', organizationId, memberId, memberKey: authority().memberKey, currentManifest: rotated.manifest, currentKeys: opened,
      challenge: { issuedAt: '2026-12-09T08:00:00Z', approverSetRevision: '5', approvers: [approver()] },
    })
    expect(rotatedAgain.manifest).toMatchObject({ keyVersion: 3, previousSigningKeySuiteId: HYBRID })
    expect(decodeBase64Url(rotatedAgain.manifest.continuitySignature!)).toHaveLength(3373)
    await verifyApproverManifestChain([v2, rotated.manifest, rotatedAgain.manifest], organizationId)
  })

  it('opens a v3 key set only with its message and seed-root wraps', async () => {
    const { manifest: v2, keys } = await frozenV2KeySet()
    const { manifest, wraps } = await buildApproverKeySetChange({
      kind: 'rotate', organizationId, memberId, memberKey: authority().memberKey, currentManifest: v2, currentKeys: keys,
      challenge: { issuedAt: '2026-12-08T08:00:00Z', approverSetRevision: '4', approvers: [approver()] },
    })
    const asPurpose9 = wraps.map((wrap) => wrap.descriptor.purpose === 10 ? { ...wrap, descriptor: { ...wrap.descriptor, purpose: 9 } } : wrap)
    expect(await failureCode(openOwnApproverKeys(manifest, asPurpose9, authority()))).toBe('approver-not-recipient')
    // A root of another key set derives a different hybrid key and never signs for this manifest.
    const other = await buildApproverKeySetChange({
      kind: 'rebootstrap', organizationId, memberId, memberKey: authority().memberKey, currentManifest: v2,
      challenge: { issuedAt: '2026-12-08T08:00:00Z', approverSetRevision: '4', approvers: [approver()] },
    })
    const swappedRoot = wraps.map((wrap) => wrap.descriptor.purpose === 10 ? other.wraps.find((candidate) => candidate.descriptor.purpose === 10)! : wrap)
    expect(await failureCode(openOwnApproverKeys(manifest, swappedRoot, authority()))).toBe('manifest-fingerprint-mismatch')
  })

  it('does not add approvers to a frozen key set; it must be rotated to v3 first', async () => {
    const { manifest, keys } = await frozenV2KeySet()
    expect(await failureCode(buildApproverKeySetChange({
      kind: 'addApprovers', organizationId, memberId, memberKey: authority().memberKey, currentManifest: manifest, currentKeys: keys,
      challenge: { issuedAt: '2026-12-08T08:00:00Z', approverSetRevision: '4', approvers: [approver()] },
    }))).toBe('unsupported-version')
  })
})
