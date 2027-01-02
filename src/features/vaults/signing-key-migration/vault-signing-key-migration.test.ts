import { generateAgentKeyPair } from '@palladin/crypto-testing'
import {
  createVaultProtocolPayload, generateRecipientKeyPairHandle, generateSigningKeyPairHandle, openMemberVaultKeyHandle,
  openVaultDerivedKey, openVaultSigningKey, sealVaultDerivedKey, signVaultObjectWithKey, SIGNATURE_SUITE,
  toBase64Url, type SecretKeyHandle, type SigningKeyPublication, pinSigningKey, vaultSigningKeyContinuityTranscript,
  VAULT_SIGNING_KEY_CONTINUITY_CONTEXT, verifyVaultObjectWithSuite, verifyWithSuite, toBase64,
  ENVELOPE_PURPOSE, AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN, KEY_WRAPPER_PURPOSE,
  RECIPIENT_KEY_KIND, wrapKeyForRecipient, type AgentWrappedVaultKeyContract,
  vaultSigningPublication, verifyProducerSignature, type CanonicalJson, agentWrappedVdkDigest,
  DiscoveryResignRefusedError, buildCanonicalScriptExecutionManifest, sealCanonicalScriptExecutionPackage, type MemberSecretV1,
} from '@palladin/crypto'
import { HTTPError } from 'ky'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/crypto/fixtures/client-signing-keys-v1/fixture.json'
import type { EncryptedVaultDetail } from '../sync/member-sync-api'
import type { VaultSigningKeyMigrationSource } from './migration-api'

const mocks = vi.hoisted(() => ({
  getVault: vi.fn(),
  getSource: vi.fn(),
  migrate: vi.fn(),
  buildScriptPackage: vi.fn(),
}))
vi.mock('../script-execution-package', () => ({ buildCompleteScriptExecutionPackage: mocks.buildScriptPackage }))
vi.mock('../sync/member-sync-api', () => ({ getEncryptedVault: mocks.getVault }))
vi.mock('./migration-api', async (original) => ({
  ...await original<typeof import('./migration-api')>(),
  getVaultSigningKeyMigrationSource: mocks.getSource,
  migrateVaultSigningKey: mocks.migrate,
}))

import i18n from '../../../shared/lib/i18n'
import { useAuthStore } from '../../auth'
import { testKey } from '../../../test/test-keys'
import {
  buildVaultSigningKeyMigration, loadOwnedVaultSigningKey, prepareVaultForSigning, ScriptAgentKeyUpgradeRequiredError, signingUpgradeErrorKey,
  UnverifiedScriptGrantError,
} from './vault-signing-key-migration'

const { organizationId, vaultId } = fixture.scope
const scope = { organizationId, vaultId }
// A frozen Ed25519 Vault signing key v1, generated in the core for each fixture Vault.
let ed25519Publication: SigningKeyPublication
const memberId = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d'
const metadata = { schema: 'palladin.member-vault-metadata.v1', name: 'Fixture', description: null, icon: null,
  color: null, grantMode: 'granular' } as const
const agentId = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
const grantId = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'

function descriptor(purpose: number, keyVersion: number) {
  return {
    protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1', purpose: purpose as never, scope,
    resourceRevision: '1', keyVersion, memberKeyGeneration: 1, binding: { wrappingVaultKeyVersion: 1 },
  }
}

/** A Vault key handle with its encrypted Vault material, created by the core. */
async function createdVaultKey(): Promise<{ vaultKey: SecretKeyHandle; created: Awaited<ReturnType<typeof createVaultProtocolPayload>> }> {
  const member = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
  const created = await createVaultProtocolPayload({ organizationId, vaultId, memberId, memberKeyVersion: 1, memberKey, metadata })
  const vaultKey = await openMemberVaultKeyHandle(created.creatorVaultKey, memberKey)
  member.privateKey.free()
  return { vaultKey, created }
}

/** A Vault Discovery key handle of another Vault, for substituted wrappers. */
async function foreignVdk(): Promise<SecretKeyHandle> {
  const { vaultKey, created } = await createdVaultKey()
  try {
    return openVaultDerivedKey(created.discoveryKey, vaultKey, { organizationId, vaultId, keyVersion: 1 }, 'vault-discovery-key')
  } finally { vaultKey.free() }
}

/** A Vault created before client-signing-keys v1: Ed25519 signing key v1 with a FULL grant signed by it. */
async function ed25519Vault() {
  const { vaultKey, created } = await createdVaultKey()
  const agent = generateAgentKeyPair()
  const signing = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519)
  ed25519Publication = { signatureSuiteId: SIGNATURE_SUITE.ed25519, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(signing.publicKey) }
  const ed25519Signing = { publication: ed25519Publication, privateKey: signing.privateKey }
  const vault = {
    id: vaultId, organizationId, memberKeyGeneration: 1,
    currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 },
    discoveryKey: created.discoveryKey,
    vaultPrivateKeys: [
      created.vaultPrivateKeys.find((envelope) => envelope.descriptor.purpose === ENVELOPE_PURPOSE.agentMessagePrivateByVk)!,
      sealVaultDerivedKey(vaultKey, descriptor(ENVELOPE_PURPOSE.manifestPrivateByVk, 1), signing.privateKey),
    ],
    vaultAgentMessageKeySuiteId: created.vaultAgentMessagePublicKey.schemeId,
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
  // client-signing-keys v1 frozenCanonicalization: the frozen transcript writes absent wrapper fields as null.
  const frozenTranscript = {
    ...unsigned,
    wrappedVaultKey: {
      ...wrappedVaultKey,
      descriptor: {
        ...wrappedVaultKey.descriptor, memberKeyGeneration: null, parentDescriptorHash: null,
        scope: { ...wrappedVaultKey.descriptor.scope, entryId: null, memberId: null },
      },
    },
  }
  const frozenWrapper: AgentWrappedVaultKeyContract = {
    ...unsigned,
    producerSignature: await signVaultObjectWithKey(ed25519Signing, AGENT_WRAPPED_VAULT_KEY_SIGNATURE_DOMAIN,
      frozenTranscript as unknown as CanonicalJson),
  }
  const vdk = openVaultDerivedKey(created.discoveryKey, vaultKey, { organizationId, vaultId, keyVersion: 1 }, 'vault-discovery-key')
  const wrappedVdk = await wrapKeyForRecipient(vdk, {
    keySuiteId: agent.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, keyVersion: 2, publicKey: agent.publicKey,
  }, {
    purpose: KEY_WRAPPER_PURPOSE.agentVaultDiscoveryKey,
    scope: { organizationId, vaultId, agentId },
    resourceRevision: '1', wrappedKeyVersion: 1,
  })
  const frozenManifest = {
    protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1', wrapperSuiteId: wrappedVdk.descriptor.wrapperSuiteId,
    signatureSuiteId: 'palladin-ed25519-v1', organizationId, vaultId, agentId,
    agentX25519Fingerprint: wrappedVdk.descriptor.recipientFingerprint,
    agentEd25519Fingerprint: pinSigningKey(fixture.agentKeySets.ed25519Current.current).fingerprint,
    vaultSigningPublicKey: ed25519Publication.publicKey,
    vaultSigningKeyFingerprint: pinSigningKey(ed25519Publication).fingerprint,
    manifestSigningKeyVersion: 1, agentMessageKeyVersion: 1, vdkVersion: 1,
    agentWrappedVdkDigest: agentWrappedVdkDigest(wrappedVdk), manifestRevision: '14',
    issuedAt: '2026-12-01T08:00:00Z', minimumAgentRuntimeProtocol: 2,
  }
  const manifestSignature = await signVaultObjectWithKey(ed25519Signing, 'PLDNV2SIG:VAULT-MANIFEST:', frozenManifest as CanonicalJson)
  const discoveryEnvelope = {
    protocolVersion: 2, organizationId, vaultId, agentId, vdkVersion: 1, wrappedVdk, manifestRevision: '14', manifestSignature,
  }
  const source: VaultSigningKeyMigrationSource = {
    manifestSigningKeyVersion: 1,
    signatureSuiteId: 'palladin-ed25519-v1',
    discoveryAgents: [{
      agentId, agentName: null, encryptionPublicKey: toBase64(agent.publicKey), encryptionKeySuiteId: agent.keySuiteId,
      ed25519PublicKey: 'unused', recipientKeyVersion: 2, status: 'current', manifestRevision: '14',
      agentSigningKey: fixture.agentKeySets.hybridCurrent.current,
      envelope: discoveryEnvelope,
      manifest: { ...frozenManifest, signature: manifestSignature },
    }],
    fullGrants: [{ grantId, agentId, agentWrappedVaultKey: frozenWrapper }],
    scriptExecutionGrants: [],
  }
  return { vault, vaultKey, source, frozenWrapper, agent, wrappedVdk, signing: ed25519Signing }
}

const scriptEntryId = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a'
const scriptSecret = {
  schema: 'palladin.member-secret.v1', memberLabel: 'Script', agentLabel: 'Script', discoverable: true, description: null,
  icon: null, color: null, entryType: 'script',
  content: { source: 'echo fixture', interpreter: 'bash', refs: [], customFields: [],
    execution: { contractVersion: 1, description: 'Fixture', parameters: [], returnResultToAgent: false } },
  agentFieldAccess: { memberLabel: 'never', agentLabel: 'discovery', description: 'discovery', icon: 'never', color: 'never',
    entryType: 'discovery', 'script.interpreter': 'discovery', notes: 'never' },
} as unknown as MemberSecretV1

/** A migration-source row whose stored package the Vault's frozen Ed25519 key signed for `agent`. */
async function storedScriptGrant(
  { agent, signing }: Pick<Awaited<ReturnType<typeof ed25519Vault>>, 'agent' | 'signing'>,
  changed: { organizationId?: string; vaultId?: string } = {},
): Promise<VaultSigningKeyMigrationSource['scriptExecutionGrants'][number]> {
  const scriptExecutionPackage = await sealCanonicalScriptExecutionPackage({
    manifest: buildCanonicalScriptExecutionManifest({
      ...scope, ...changed, agentId, agentAccessEpoch: 3, scriptEntryId, scriptRevision: '7', memberSecret: scriptSecret, referenceRevisions: {},
    }),
    grantId, packageRevision: '8', recipientAgentKeyVersion: 2,
    recipientAgentKey: { keySuiteId: agent.keySuiteId, publicKey: agent.publicKey },
    vaultSigningKeyVersion: 1, vaultSigningPrivateKey: signing.privateKey, entries: [],
  })
  return { grantId, agentId, publicKey: toBase64(agent.publicKey), keySuiteId: agent.keySuiteId, recipientKeyVersion: 2, scriptExecutionPackage }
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
    const opened = openVaultSigningKey(request.manifestSigningPrivateKey, vaultKey, { organizationId, vaultId, keyVersion: 2 }, next)
    expect(opened.kind).toBe('signing-private-key')
    opened.free()

    // Re-sign only: the stored wrapped VDK is kept byte for byte under a new hybrid manifest.
    const [discovery] = request.agentDiscoveryEnvelopes
    expect(discovery.agentId).toBe(agentId)
    expect(discovery.envelope.wrappedVdk).toEqual(source.discoveryAgents[0].envelope.wrappedVdk)
    const { signature, ...unsignedManifest } = discovery.manifest as Record<string, unknown>
    expect(discovery.envelope).toMatchObject({ manifestRevision: '15', manifestSignature: signature })
    expect(unsignedManifest).toMatchObject({
      manifestSigningKeyVersion: 2, manifestRevision: '15', signatureSuiteId: next.signatureSuiteId,
      agentWrappedVdkDigest: source.discoveryAgents[0].manifest.agentWrappedVdkDigest,
    })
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
    const { producerSignature } = frozenWrapper
    // The signature is random: always swap its first character for a different one.
    const forged = { ...frozenWrapper, producerSignature: `${producerSignature.startsWith('A') ? 'B' : 'A'}${producerSignature.slice(1)}` }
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

  it('refuses to re-sign a Discovery wrapper the current manifest does not bind', async () => {
    const { vault, vaultKey, source, agent } = await ed25519Vault()
    const [item] = source.discoveryAgents
    const substitutedVdk = await wrapKeyForRecipient(await foreignVdk(), {
      keySuiteId: agent.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, keyVersion: 2, publicKey: agent.publicKey,
    }, { purpose: KEY_WRAPPER_PURPOSE.agentVaultDiscoveryKey, scope: { organizationId, vaultId, agentId }, resourceRevision: '1', wrappedKeyVersion: 1 })
    const withItem = (changed: Partial<typeof item>) => ({ ...source, discoveryAgents: [{ ...item, ...changed }] })
    await expect(buildVaultSigningKeyMigration(vault, withItem({ envelope: { ...item.envelope, wrappedVdk: substitutedVdk } }), vaultKey))
      .rejects.toBeInstanceOf(DiscoveryResignRefusedError)
    // A manifest that names the substituted wrapper but is not signed by the current Vault key.
    const forgedManifest = { ...item.manifest, agentWrappedVdkDigest: agentWrappedVdkDigest(substitutedVdk) }
    await expect(buildVaultSigningKeyMigration(vault, withItem({
      envelope: { ...item.envelope, wrappedVdk: substitutedVdk }, manifest: forgedManifest,
    }), vaultKey)).rejects.toThrow('Stored Discovery manifest is not signed by the current Vault key')
    // The Agent rotated its encryption key: the stored wrapper no longer addresses its current key.
    const rotatedAgent = generateAgentKeyPair()
    await expect(buildVaultSigningKeyMigration(vault, withItem({ encryptionPublicKey: toBase64(rotatedAgent.publicKey) }), vaultKey))
      .rejects.toThrow('Stored Discovery wrapper does not match its Agent and Vault')
  })

  it('rebuilds Script packages in place with the new hybrid key', async () => {
    const world = await ed25519Vault()
    const { vault, vaultKey, source } = world
    const scriptGrant = await storedScriptGrant(world)
    const previous = scriptGrant.scriptExecutionPackage
    mocks.buildScriptPackage.mockResolvedValue({ ...previous, packageRevision: '9', encodedPackageCiphertext: 'sealed' })
    const request = await buildVaultSigningKeyMigration(vault, { ...source, scriptExecutionGrants: [scriptGrant] }, vaultKey)
    expect(mocks.buildScriptPackage).toHaveBeenCalledWith(expect.objectContaining({
      grantId, packageRevision: '9', agentAccessEpoch: 3, recipientAgentKeyVersion: 2, agentPublicKey: scriptGrant.publicKey,
      vaultSigning: expect.objectContaining({ publication: vaultSigningPublication(request.vaultManifestSigningPublicKey) }),
    }))
    expect(request.scriptExecutionPackages).toEqual([{ grantId, scriptExecutionPackage: expect.objectContaining({ packageRevision: '9' }) }])

    mocks.buildScriptPackage.mockResolvedValue({ ...previous, scriptRevision: '8', packageRevision: '9' })
    await expect(buildVaultSigningKeyMigration(vault, { ...source, scriptExecutionGrants: [scriptGrant] }, vaultKey))
      .rejects.toThrow('Script package changed while preparing the migration')
  })

  it('never rebuilds or uploads a Script package the current Vault key did not sign for that grant and Agent key', async () => {
    const world = await ed25519Vault()
    const { vault, vaultKey, source } = world
    const grant = await storedScriptGrant(world)
    const stored = grant.scriptExecutionPackage
    const otherKey = generateAgentKeyPair()
    const otherId = '9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f'
    const foreignSigning = { privateKey: (await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519)).privateKey, publication: ed25519Publication }
    const rejected: [string, typeof grant][] = [
      // The server names a recipient key of its own, alone or consistently in the package.
      ['recipient key', { ...grant, publicKey: toBase64(otherKey.publicKey) }],
      ['recipient key inside the package', await storedScriptGrant({ agent: otherKey, signing: foreignSigning })],
      ['recipient key version', { ...grant, recipientKeyVersion: 3 }],
      ['grant', { ...grant, grantId: otherId }],
      ['Agent', { ...grant, agentId: otherId }],
      ['grant in the package too', { ...grant, grantId: otherId, scriptExecutionPackage: { ...stored, grantId: otherId } }],
      ['Script Entry', { ...grant, scriptExecutionPackage: { ...stored, scriptEntryId: otherId } }],
      ['Script scopes', { ...grant, scriptExecutionPackage: { ...stored,
        scopes: [...stored.scopes, { entryId: otherId, entryRevision: '1', isScript: false }] } }],
      // Signed by this key, but for another Vault or organization.
      ['Vault', await storedScriptGrant(world, { vaultId: otherId })],
      ['organization', await storedScriptGrant(world, { organizationId: otherId })],
    ]
    for (const [name, scriptGrant] of rejected) {
      vi.clearAllMocks()
      mocks.getVault.mockResolvedValue(vault)
      mocks.getSource.mockResolvedValue({ ...source, scriptExecutionGrants: [scriptGrant] })
      mocks.buildScriptPackage.mockResolvedValue({ ...scriptGrant.scriptExecutionPackage, packageRevision: '9' })
      await expect(prepareVaultForSigning(vaultId, vaultKey), name).rejects.toBeInstanceOf(UnverifiedScriptGrantError)
      expect(mocks.buildScriptPackage, name).not.toHaveBeenCalled()
      expect(mocks.migrate, name).not.toHaveBeenCalled()
    }
  })

  it('tells the member how to recover, in both languages', () => {
    const key = signingUpgradeErrorKey(new UnverifiedScriptGrantError())!
    expect(i18n.t(key, { lng: 'en' })).toContain('Revoke that grant')
    expect(i18n.t(key, { lng: 'pl' })).toContain('Cofnij ten dostęp')
    expect(signingUpgradeErrorKey(new Error('other'))).toBeNull()
  })

  it('refuses the migration before any request when a Script grant Agent still has a read-only key', async () => {
    const world = await ed25519Vault()
    const { vault, vaultKey, source } = world
    const scriptGrant = await storedScriptGrant(world)
    mocks.buildScriptPackage.mockClear()
    await expect(buildVaultSigningKeyMigration(vault, {
      ...source,
      scriptExecutionGrants: [{ ...scriptGrant, keySuiteId: 'palladin-x25519-sealed-box-v1' }],
    }, vaultKey)).rejects.toBeInstanceOf(ScriptAgentKeyUpgradeRequiredError)
    expect(mocks.buildScriptPackage).not.toHaveBeenCalled()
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

describe('loadOwnedVaultSigningKey', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('never publishes a migration after the owning unlocked session locks', async () => {
    const { vault, vaultKey, source } = await ed25519Vault()
    useAuthStore.getState().unlockVault(testKey(1), testKey(2), undefined, undefined, 1)
    const owner = useAuthStore.getState().privateKey!
    let answerSource!: () => void
    mocks.getVault.mockResolvedValue(vault)
    mocks.getSource.mockImplementation(() => new Promise(resolve => { answerSource = () => resolve(source) }))

    const loading = loadOwnedVaultSigningKey(vaultId, vaultKey, owner)
    await vi.waitFor(() => expect(mocks.getSource).toHaveBeenCalledOnce())
    useAuthStore.getState().lockVault()
    answerSource()

    await expect(loading).rejects.toThrow('Vault was locked')
    expect(mocks.getSource).toHaveBeenCalledWith(vaultId, expect.objectContaining({ aborted: true }))
    expect(mocks.migrate).not.toHaveBeenCalled()
  })
})
