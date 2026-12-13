import { generateAgentKeyPair } from '@palladin/crypto-testing'
import {
  createVaultProtocolPayload, generateRecipientKeyPairHandle, generateSigningKeyPairHandle, KEY_WRAPPER_PURPOSE,
  KEY_WRAPPER_SUITE, openMemberVaultKeyHandle, openVaultDerivedKey, pinSigningKey, RECIPIENT_KEY_KIND,
  recipientFingerprint, SIGNATURE_SUITE, toBase64, toBase64Url, verifyVaultObjectWithSuite, AgentSigningKeyUnavailableError,
  createAgentDiscoveryMaterial, type DiscoveryAgent, generateHybridVaultSigningKey, VaultSigningKeyMismatchError,
} from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/client-signing-keys-v1/fixture.json'

const organizationId = '11111111-1111-4111-8111-111111111111'
const vaultId = '22222222-2222-4222-8222-222222222222'
const agentId = '44444444-4444-4444-8444-444444444444'
const agentSigningKey = fixture.agentKeySets.hybridCurrent.current
const hybridManifest = fixture.vectors.find((vector) => vector.name === 'manifest-hybrid-current-agent-key')!.manifest!

/** The VDK and Vault Agent Message key of a Vault created by the core, as handles. */
async function vaultDiscoveryKeys() {
  const member = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
  const created = await createVaultProtocolPayload({
    organizationId, vaultId, memberId: '55555555-5555-4555-8555-555555555555', memberKeyVersion: 1, memberKey,
    metadata: { schema: 'palladin.member-vault-metadata.v1', name: 'V', description: null, icon: null, color: null, grantMode: 'granular' },
  })
  const vaultKey = await openMemberVaultKeyHandle(created.creatorVaultKey, memberKey)
  const expected = { organizationId, vaultId, keyVersion: 1 }
  const message = created.vaultPrivateKeys.find((envelope) => envelope.descriptor.purpose === 3)!
  const keys = {
    vdk: openVaultDerivedKey(created.discoveryKey, vaultKey, expected, 'vault-discovery-key'),
    agentMessagePrivateKey: openVaultDerivedKey(message, vaultKey, expected, 'vault-agent-message-private-key'),
    agentMessageKeySuiteId: created.vaultAgentMessagePublicKey.schemeId,
    agentMessagePublicKey: created.vaultAgentMessagePublicKey.encodedPublicKey,
  }
  vaultKey.free(); member.privateKey.free()
  return keys
}

describe('hybrid Discovery manifest (client-signing-keys v1)', () => {
  it('names the Agent current signing key and signs with the Vault hybrid key', async () => {
    const agent = generateAgentKeyPair()
    const { vdk, agentMessagePrivateKey, agentMessageKeySuiteId, agentMessagePublicKey } = await vaultDiscoveryKeys()
    const vaultSigning = await generateHybridVaultSigningKey(8)
    try {
      const material = await createAgentDiscoveryMaterial({
        agentId, encryptionPublicKey: toBase64(agent.publicKey), encryptionKeySuiteId: agent.keySuiteId,
        recipientKeyVersion: 9, manifestRevision: '12', agentSigningKey,
      }, { organizationId, vaultId }, { vdkVersion: 6, agentMessageKeyVersion: 7 }, {
        vdk, agentMessagePrivateKey, agentMessageKeySuiteId,
        manifestSigning: vaultSigning,
      }, new Date('2026-07-26T03:00:00.123Z'))

      expect(Object.keys(material.manifest).sort()).toEqual(Object.keys(hybridManifest).sort())
      expect(material.manifest).not.toHaveProperty('agentEd25519Fingerprint')
      expect(material.manifest).toMatchObject({
        signatureSuiteId: 'palladin-ed25519-mldsa65-v1',
        wrapperSuiteId: KEY_WRAPPER_SUITE.active,
        vaultAgentMessageKeySuiteId: KEY_WRAPPER_SUITE.active,
        vaultAgentMessagePublicKey: toBase64Url(Uint8Array.from(Buffer.from(agentMessagePublicKey, 'base64'))),
        vaultSigningPublicKey: vaultSigning.publication.publicKey,
        vaultSigningKeyFingerprint: pinSigningKey(vaultSigning.publication).fingerprint,
        manifestSigningKeyVersion: 8,
        manifestRevision: '13',
        // Same Agent key as the protocol vector, so the same signature-suite fingerprint (key kind 2).
        agentSigningKeySuiteId: hybridManifest.agentSigningKeySuiteId,
        agentSigningKeyVersion: hybridManifest.agentSigningKeyVersion,
        agentSigningKeyFingerprint: hybridManifest.agentSigningKeyFingerprint,
      })
      const { signature, ...unsigned } = material.manifest
      expect(material.envelope.manifestSignature).toBe(signature)
      await verifyVaultObjectWithSuite({
        pinned: pinSigningKey(vaultSigning.publication),
        publication: vaultSigning.publication,
        signatureSuiteId: material.manifest.signatureSuiteId,
        domainPrefix: 'PLDNV2SIG:VAULT-MANIFEST:',
        unsignedObject: unsigned,
        signature,
      })

      // The VDK is sealed to the Agent's published encryption key and version.
      expect(material.envelope.wrappedVdk.descriptor).toMatchObject({
        purpose: KEY_WRAPPER_PURPOSE.agentVaultDiscoveryKey, wrappedKeyVersion: 6,
        scope: { organizationId, vaultId, agentId }, recipientKeyKind: RECIPIENT_KEY_KIND.agentEncryption, recipientKeyVersion: 9,
        recipientFingerprint: recipientFingerprint({
          keySuiteId: agent.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, publicKey: agent.publicKey,
        }),
      })
    } finally {
      vdk.free(); agentMessagePrivateKey.free(); vaultSigning.privateKey.free()
    }
  })

  it('refuses a legacy Agent encryption key with key-migration-pending', async () => {
    const legacyAgent = generateAgentKeyPair(KEY_WRAPPER_SUITE.legacy)
    const { vdk, agentMessagePrivateKey, agentMessageKeySuiteId } = await vaultDiscoveryKeys()
    const keys = { vdk, agentMessagePrivateKey, agentMessageKeySuiteId, manifestSigning: await generateHybridVaultSigningKey(1) }
    await expect(createAgentDiscoveryMaterial({
      agentId, recipientKeyVersion: 1, manifestRevision: null, agentSigningKey,
      encryptionPublicKey: toBase64(legacyAgent.publicKey), encryptionKeySuiteId: KEY_WRAPPER_SUITE.legacy,
    }, { organizationId, vaultId }, { vdkVersion: 1, agentMessageKeyVersion: 1 }, keys)).rejects.toMatchObject({ code: 'key-migration-pending' })
  })

  it('never signs a frozen manifest and refuses an Agent without its signing key publication', async () => {
    const xwingAgent = generateAgentKeyPair()
    const discovery = await vaultDiscoveryKeys()
    const ed25519Pair = await generateSigningKeyPairHandle(SIGNATURE_SUITE.ed25519)
    const ed25519Key = { privateKey: ed25519Pair.privateKey, publication: {
      signatureSuiteId: SIGNATURE_SUITE.ed25519, keyKind: 3, keyVersion: 1, publicKey: toBase64Url(ed25519Pair.publicKey) } }
    const agent = (signingKey: DiscoveryAgent['agentSigningKey']): DiscoveryAgent => ({
      agentId, encryptionPublicKey: toBase64(xwingAgent.publicKey), encryptionKeySuiteId: xwingAgent.keySuiteId,
      recipientKeyVersion: 1, manifestRevision: null, agentSigningKey: signingKey,
    })
    const keys = (manifestSigning: typeof ed25519Key) => ({
      vdk: discovery.vdk, agentMessagePrivateKey: discovery.agentMessagePrivateKey,
      agentMessageKeySuiteId: discovery.agentMessageKeySuiteId, manifestSigning,
    })
    const versions = { vdkVersion: 1, agentMessageKeyVersion: 1 }
    const scope = { organizationId, vaultId }

    await expect(createAgentDiscoveryMaterial(agent(agentSigningKey), scope, versions, keys(ed25519Key)))
      .rejects.toBeInstanceOf(VaultSigningKeyMismatchError)
    const hybrid = await generateHybridVaultSigningKey(2)
    await expect(createAgentDiscoveryMaterial(agent(null), scope, versions, keys(hybrid)))
      .rejects.toBeInstanceOf(AgentSigningKeyUnavailableError)
    await expect(createAgentDiscoveryMaterial(agent({ ...agentSigningKey, keyKind: 3 }), scope, versions, keys(hybrid)))
      .rejects.toBeInstanceOf(AgentSigningKeyUnavailableError)
  })
})
