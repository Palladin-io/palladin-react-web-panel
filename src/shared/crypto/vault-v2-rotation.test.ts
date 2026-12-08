import { generateRecipientKeyPair, KEY_WRAPPER_SUITE, openKey, pinSigningKey, RECIPIENT_KEY_KIND, verifyVaultObjectWithSuite } from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import fixture from './fixtures/client-signing-keys-v1/fixture.json'
import { toBase64 } from './encoding'
import { encodeBase64Url } from './vault-v2-bytes'
import { AgentSigningKeyUnavailableError, createAgentDiscoveryMaterial, type DiscoveryAgent } from './vault-v2-rotation'
import { generateHybridVaultSigningKey, openedVaultSigningKey, VaultSigningKeyMismatchError } from './vault-signing-key'
import { loadSodium, randomBytes, wipe } from './sodium'

const organizationId = '11111111-1111-4111-8111-111111111111'
const vaultId = '22222222-2222-4222-8222-222222222222'
const agentId = '44444444-4444-4444-8444-444444444444'
const agentSigningKey = fixture.agentKeySets.hybridCurrent.current
const hybridManifest = fixture.vectors.find((vector) => vector.name === 'manifest-hybrid-current-agent-key')!.manifest!

describe('hybrid Discovery manifest (client-signing-keys v1)', () => {
  it('names the Agent current signing key and signs with the Vault hybrid key', async () => {
    const agent = await generateRecipientKeyPair()
    const vaultMessage = await generateRecipientKeyPair()
    const vaultSigning = await generateHybridVaultSigningKey(8)
    const vdk = await randomBytes(32)
    try {
      const material = await createAgentDiscoveryMaterial({
        agentId, encryptionPublicKey: toBase64(agent.publicKey), encryptionKeySuiteId: agent.keySuiteId,
        recipientKeyVersion: 9, manifestRevision: '12', agentSigningKey,
      }, { organizationId, vaultId }, { vdkVersion: 6, agentMessageKeyVersion: 7 }, {
        vdk, agentMessagePrivateKey: vaultMessage.privateKey, agentMessageKeySuiteId: vaultMessage.keySuiteId,
        manifestSigning: vaultSigning,
      }, new Date('2026-07-26T03:00:00.123Z'))

      expect(Object.keys(material.manifest).sort()).toEqual(Object.keys(hybridManifest).sort())
      expect(material.manifest).not.toHaveProperty('agentEd25519Fingerprint')
      expect(material.manifest).toMatchObject({
        signatureSuiteId: 'palladin-ed25519-mldsa65-v1',
        wrapperSuiteId: KEY_WRAPPER_SUITE.active,
        vaultAgentMessageKeySuiteId: KEY_WRAPPER_SUITE.active,
        vaultAgentMessagePublicKey: encodeBase64Url(vaultMessage.publicKey),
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

      const wrapped = material.envelope.wrappedVdk
      const opened = await openKey(wrapped.descriptor, wrapped.encodedSealedKeyPackage, {
        keySuiteId: agent.keySuiteId, keyKind: RECIPIENT_KEY_KIND.agentEncryption, keyVersion: 9,
        publicKey: agent.publicKey, privateKey: agent.privateKey,
      })
      expect(opened).toEqual(vdk)
      wipe(opened)
    } finally {
      wipe(agent.privateKey); wipe(vaultMessage.privateKey); wipe(vaultSigning.privateKey); wipe(vdk)
    }
  })

  it('keeps a legacy message key manifest without the suite field and refuses a legacy Agent encryption key', async () => {
    const sodium = await loadSodium()
    const legacyAgent = sodium.crypto_box_keypair()
    const vaultMessage = sodium.crypto_box_keypair()
    const xwingAgent = await generateRecipientKeyPair()
    const base = { agentId, recipientKeyVersion: 1, manifestRevision: null, agentSigningKey }
    const keys = {
      vdk: await randomBytes(32), agentMessagePrivateKey: vaultMessage.privateKey,
      agentMessageKeySuiteId: KEY_WRAPPER_SUITE.legacy, manifestSigning: await generateHybridVaultSigningKey(1),
    }
    const versions = { vdkVersion: 1, agentMessageKeyVersion: 1 }
    const material = await createAgentDiscoveryMaterial({
      ...base, encryptionPublicKey: toBase64(xwingAgent.publicKey), encryptionKeySuiteId: xwingAgent.keySuiteId,
    }, { organizationId, vaultId }, versions, keys)
    expect(material.manifest).not.toHaveProperty('vaultAgentMessageKeySuiteId')
    await expect(createAgentDiscoveryMaterial({
      ...base, encryptionPublicKey: toBase64(legacyAgent.publicKey), encryptionKeySuiteId: KEY_WRAPPER_SUITE.legacy,
    }, { organizationId, vaultId }, versions, keys)).rejects.toMatchObject({ code: 'key-migration-pending' })
  })

  it('never signs a frozen manifest and refuses an Agent without its signing key publication', async () => {
    const xwingAgent = await generateRecipientKeyPair()
    const vaultMessage = await generateRecipientKeyPair()
    const ed25519Key = await openedVaultSigningKey(
      fixture.vaultKeys['1'], Uint8Array.from(Buffer.from(fixture.vaultPrivateKeysHex['1'], 'hex')))
    const agent = (signingKey: DiscoveryAgent['agentSigningKey']): DiscoveryAgent => ({
      agentId, encryptionPublicKey: toBase64(xwingAgent.publicKey), encryptionKeySuiteId: xwingAgent.keySuiteId,
      recipientKeyVersion: 1, manifestRevision: null, agentSigningKey: signingKey,
    })
    const keys = (manifestSigning: typeof ed25519Key) => ({
      vdk: new Uint8Array(32), agentMessagePrivateKey: vaultMessage.privateKey,
      agentMessageKeySuiteId: vaultMessage.keySuiteId, manifestSigning,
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
