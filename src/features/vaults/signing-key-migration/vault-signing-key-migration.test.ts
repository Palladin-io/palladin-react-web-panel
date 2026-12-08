import { generateRecipientKeyPair, pinSigningKey, vaultSigningKeyContinuityTranscript, VAULT_SIGNING_KEY_CONTINUITY_CONTEXT, verifyVaultObjectWithSuite, verifyWithSuite } from '@palladin/crypto'
import { HTTPError } from 'ky'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/crypto/fixtures/client-signing-keys-v1/fixture.json'
import { toBase64 } from '../../../shared/crypto/encoding'
import { ENVELOPE_PURPOSE } from '../../../shared/crypto/envelope'
import {
  AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN,
  KEY_WRAPPER_PURPOSE,
  RECIPIENT_KEY_KIND,
  wrapKeyForRecipient,
  type AgentWrappedVaultKeyContract,
} from '../../../shared/crypto/key-wrapper'
import { loadSodium, randomBytes } from '../../../shared/crypto/sodium'
import { openVaultDerivedEnvelope, sealVaultDerivedEnvelope } from '../../../shared/crypto/vault-protocol'
import {
  openedVaultSigningKey,
  vaultSigningPublication,
  verifyProducerSignature,
} from '../../../shared/crypto/vault-signing-key'
import { signVaultObject, type CanonicalJson } from '../../../shared/crypto/vault-v2-signatures'
import type { EncryptedVaultDetail } from '../sync/member-sync-api'
import type { VaultSigningKeyMigrationSource } from './migration-api'

const mocks = vi.hoisted(() => ({
  getVault: vi.fn(),
  getSource: vi.fn(),
  migrate: vi.fn(),
}))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('./migration-api', async (original) => ({
  ...await original<typeof import('./migration-api')>(),
  getVaultSigningKeyMigrationSource: mocks.getSource,
  migrateVaultSigningKey: mocks.migrate,
}))

import { buildVaultSigningKeyMigration, prepareVaultForSigning } from './vault-signing-key-migration'
import { ScriptPackageHybridSigningUnavailableError } from '../script-execution-package'

const { organizationId, vaultId } = fixture.scope
const scope = { organizationId, vaultId }
const ed25519Publication = fixture.vaultKeys['1']
const ed25519Seed = () => Uint8Array.from(Buffer.from(fixture.vaultPrivateKeysHex['1'], 'hex'))
const agentId = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
const grantId = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'

function descriptor(purpose: number, keyVersion: number) {
  return {
    protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1', purpose: purpose as never, scope,
    resourceRevision: '1', keyVersion, memberKeyGeneration: 1, binding: { wrappingVaultKeyVersion: 1 },
  }
}

/** A Vault created before client-signing-keys v1: Ed25519 signing key v1 with a FULL grant signed by it. */
async function ed25519Vault() {
  const sodium = await loadSodium()
  const vaultKey = await randomBytes(32)
  const vaultMessage = await generateRecipientKeyPair()
  const agent = await generateRecipientKeyPair()
  const vault = {
    id: vaultId, organizationId, memberKeyGeneration: 1,
    currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 },
    discoveryKey: await sealVaultDerivedEnvelope(vaultKey, descriptor(ENVELOPE_PURPOSE.vaultDiscoveryKeyByVk, 1), await randomBytes(32)),
    vaultPrivateKeys: [
      await sealVaultDerivedEnvelope(vaultKey, descriptor(ENVELOPE_PURPOSE.agentMessagePrivateByVk, 1), vaultMessage.privateKey),
      await sealVaultDerivedEnvelope(vaultKey, descriptor(ENVELOPE_PURPOSE.manifestPrivateByVk, 1),
        sodium.crypto_sign_seed_keypair(ed25519Seed()).privateKey),
    ],
    vaultAgentMessageKeySuiteId: vaultMessage.keySuiteId,
    vaultManifestSigningPublicKey: {
      protocolVersion: 2, schemeId: ed25519Publication.signatureSuiteId, keyKind: 2, keyVersion: 1,
      encodedPublicKey: ed25519Publication.publicKey, fingerprint: pinSigningKey(ed25519Publication).fingerprint,
    },
  } as unknown as EncryptedVaultDetail
  const wrappedVaultKey = await wrapKeyForRecipient(vaultKey, {
    keySuiteId: agent.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, keyVersion: 2, publicKey: agent.publicKey,
  }, {
    purpose: KEY_WRAPPER_PURPOSE.agentVaultKey,
    scope: { organizationId, vaultId, grantOrRequestId: grantId, agentId },
    resourceRevision: '3', wrappedKeyVersion: 1,
  })
  const unsigned = {
    vaultSigningKeyFingerprint: pinSigningKey(ed25519Publication).fingerprint,
    vaultSigningKeyVersion: 1,
    wrappedVaultKey,
  }
  const frozenWrapper: AgentWrappedVaultKeyContract = {
    ...unsigned,
    producerSignature: await signVaultObject(AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, unsigned as unknown as CanonicalJson,
      sodium.crypto_sign_seed_keypair(ed25519Seed()).privateKey),
  }
  const source: VaultSigningKeyMigrationSource = {
    manifestSigningKeyVersion: 1,
    signatureSuiteId: 'palladin-ed25519-v1',
    discoveryAgents: [{
      agentId, agentName: null, encryptionPublicKey: toBase64(agent.publicKey), encryptionKeySuiteId: agent.keySuiteId,
      ed25519PublicKey: 'unused', recipientKeyVersion: 2, status: 'current', manifestRevision: '14',
      agentSigningKey: fixture.agentKeySets.hybridCurrent.current,
    }],
    fullGrants: [{ grantId, agentId, agentWrappedVaultKey: frozenWrapper }],
    scriptExecutionGrants: [],
  }
  return { vault, vaultKey, source, frozenWrapper }
}

describe('buildVaultSigningKeyMigration', () => {
  it('builds the complete Ed25519 to hybrid migration request', async () => {
    const { vault, vaultKey, source, frozenWrapper } = await ed25519Vault()

    const request = await buildVaultSigningKeyMigration(vault, source, vaultKey)

    expect(request.expectedManifestSigningKeyVersion).toBe(1)
    const next = vaultSigningPublication(request.vaultManifestSigningPublicKey)
    expect(request.vaultManifestSigningPublicKey).toMatchObject({
      protocolVersion: 2, schemeId: 'palladin-ed25519-mldsa65-v1', keyKind: 'manifestSigning', keyVersion: 2,
      fingerprint: pinSigningKey(next).fingerprint,
    })
    expect(next.publicKey).toHaveLength(2646)
    // The new key's Ed25519 component is fresh (key-reuse).
    expect(Buffer.from(next.publicKey, 'base64url').subarray(-32))
      .not.toEqual(Buffer.from(ed25519Publication.publicKey, 'base64url'))

    // Continuity by the current Ed25519 key over the contract transcript.
    await verifyWithSuite({
      pinned: pinSigningKey(ed25519Publication),
      publication: ed25519Publication,
      envelope: { signatureSuiteId: 'palladin-ed25519-v1', signature: request.continuitySignature },
      context: VAULT_SIGNING_KEY_CONTINUITY_CONTEXT,
      message: vaultSigningKeyContinuityTranscript(scope, ed25519Publication, next),
    })

    // The new private key is sealed under the current VK as keyVersion 2 and reproduces the publication.
    expect(request.manifestSigningPrivateKey.descriptor).toMatchObject({
      purpose: ENVELOPE_PURPOSE.manifestPrivateByVk, keyVersion: 2, resourceRevision: '2', memberKeyGeneration: 1,
      binding: { wrappingVaultKeyVersion: 1 },
    })
    const opened = await openVaultDerivedEnvelope(request.manifestSigningPrivateKey, vaultKey)
    await expect(openedVaultSigningKey(next, opened)).resolves.toBeDefined()

    const [discovery] = request.agentDiscoveryEnvelopes
    expect(discovery.agentId).toBe(agentId)
    const { signature, ...unsignedManifest } = discovery.manifest as Record<string, unknown>
    expect(unsignedManifest).toMatchObject({ manifestSigningKeyVersion: 2, manifestRevision: '15' })
    await verifyVaultObjectWithSuite({
      pinned: pinSigningKey(next), publication: next, signatureSuiteId: next.signatureSuiteId,
      domainPrefix: 'PLDNV2SIG:VAULT-MANIFEST:', unsignedObject: unsignedManifest as CanonicalJson, signature: signature as string,
    })

    const [wrapper] = request.agentWrappedVaultKeys
    expect(wrapper.grantId).toBe(grantId)
    expect(wrapper.agentWrappedVaultKey.wrappedVaultKey).toEqual(frozenWrapper.wrappedVaultKey)
    expect(wrapper.agentWrappedVaultKey).toMatchObject({ signatureSuiteId: next.signatureSuiteId, vaultSigningKeyVersion: 2 })
    await verifyProducerSignature(next, AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, wrapper.agentWrappedVaultKey)
    // After the pin moves, the frozen wrapper is never accepted as current input (no downgrade).
    await expect(verifyProducerSignature(next, AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, frozenWrapper)).rejects.toThrow()
    expect(request.scriptExecutionPackages).toEqual([])
  })

  it('refuses a FULL wrapper the current Vault key did not sign or that belongs to another grant', async () => {
    const { vault, vaultKey, source, frozenWrapper } = await ed25519Vault()
    const forged = { ...frozenWrapper, producerSignature: `A${frozenWrapper.producerSignature.slice(1)}` }
    await expect(buildVaultSigningKeyMigration(vault, { ...source, fullGrants: [{ grantId, agentId, agentWrappedVaultKey: forged }] }, vaultKey))
      .rejects.toThrow()
    await expect(buildVaultSigningKeyMigration(vault, {
      ...source, fullGrants: [{ grantId: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d', agentId, agentWrappedVaultKey: frozenWrapper }],
    }, vaultKey)).rejects.toThrow('FULL grant wrapper does not match its grant')
  })

  it('refuses a source for another signing key and a Vault key that does not match its publication', async () => {
    const { vault, vaultKey, source } = await ed25519Vault()
    await expect(buildVaultSigningKeyMigration(vault, { ...source, manifestSigningKeyVersion: 2 }, vaultKey))
      .rejects.toThrow('Vault signing key changed while preparing the migration')
    const substituted = {
      ...vault,
      vaultManifestSigningPublicKey: { ...vault.vaultManifestSigningPublicKey, encodedPublicKey: fixture.agentKeySets.ed25519Current.current.publicKey },
    } as EncryptedVaultDetail
    await expect(buildVaultSigningKeyMigration(substituted, source, vaultKey))
      .rejects.toThrow('Vault signing key does not match its publication')
  })

  it('fails closed for Script packages until the hybrid package signature is available', async () => {
    const { vault, vaultKey, source } = await ed25519Vault()
    await expect(buildVaultSigningKeyMigration(vault, {
      ...source,
      scriptExecutionGrants: [{
        grantId, agentId, publicKey: 'AAAA', keySuiteId: 'palladin-xwing-v1', recipientKeyVersion: 2,
        scriptExecutionPackage: { scriptEntryId: grantId, scriptRevision: '7', packageRevision: '8', agentAccessEpoch: 3, scopes: [] },
      }],
    }, vaultKey)).rejects.toBeInstanceOf(ScriptPackageHybridSigningUnavailableError)
  })
})

function signingKeyChanged() {
  return new HTTPError(
    new Response(JSON.stringify({ errors: { generalErrors: ['errors.backend.manifest-signing-key-changed'] } }), { status: 409 }),
    new Request(`http://localhost/api/vaults/${vaultId}/manifest-signing-key`),
    {} as never,
  )
}

describe('prepareVaultForSigning', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('migrates a frozen Ed25519 Vault key once, then returns the reloaded hybrid Vault', async () => {
    const { vault, vaultKey, source } = await ed25519Vault()
    const migrated = { ...vault, vaultManifestSigningPublicKey: { ...vault.vaultManifestSigningPublicKey, schemeId: 'palladin-ed25519-mldsa65-v1', keyVersion: 2 },
      currentKeyEpoch: { ...vault.currentKeyEpoch, manifestSigningKeyVersion: 2 } }
    mocks.getVault.mockResolvedValueOnce(vault).mockResolvedValueOnce(migrated)
    mocks.getSource.mockResolvedValue(source)
    mocks.migrate.mockResolvedValue(undefined)

    await expect(prepareVaultForSigning(vaultId, vaultKey)).resolves.toBe(migrated)
    expect(mocks.migrate).toHaveBeenCalledExactlyOnceWith(vaultId, expect.objectContaining({
      expectedManifestSigningKeyVersion: 1,
      agentDiscoveryEnvelopes: [expect.objectContaining({ agentId })],
      agentWrappedVaultKeys: [expect.objectContaining({ grantId })],
      scriptExecutionPackages: [],
    }), undefined)
  })

  it('does not migrate a hybrid Vault', async () => {
    const { vault, vaultKey } = await ed25519Vault()
    const hybrid = { ...vault, vaultManifestSigningPublicKey: { ...vault.vaultManifestSigningPublicKey, schemeId: 'palladin-ed25519-mldsa65-v1' } }
    mocks.getVault.mockResolvedValue(hybrid)
    await expect(prepareVaultForSigning(vaultId, vaultKey)).resolves.toBe(hybrid)
    expect(mocks.getSource).not.toHaveBeenCalled()
  })

  it('reloads after a lost compare-and-swap and fails after the second loss', async () => {
    const { vault, vaultKey, source } = await ed25519Vault()
    mocks.getVault.mockResolvedValue(vault)
    mocks.getSource.mockResolvedValue(source)
    mocks.migrate.mockRejectedValueOnce(signingKeyChanged()).mockRejectedValueOnce(signingKeyChanged())

    await expect(prepareVaultForSigning(vaultId, vaultKey)).rejects.toBeInstanceOf(HTTPError)
    expect(mocks.migrate).toHaveBeenCalledTimes(2)
  })
})
