import {
  generateRecipientKeyPair, KEY_WRAPPER_SUITE, createVaultProtocolPayload, openedVaultSigningKey,
  signingPublicationFingerprint, vaultSigningPublication,
} from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import { openVaultDerivedEnvelope } from '@palladin/crypto'
import { openMemberVaultKey } from './vault-protocol'
import { keyBytes } from '../../test/test-keys'

const scope = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  vaultId: '22222222-2222-4222-8222-222222222222',
  memberId: '33333333-3333-4333-8333-333333333333',
}
const metadata = {
  schema: 'palladin.member-vault-metadata.v1' as const,
  name: 'Personal',
  description: null,
  icon: { kind: 'glyph' as const, value: 'shield' },
  color: '#EB4747',
  grantMode: 'granular' as const,
}

describe('createVaultProtocolPayload', () => {
  it('wraps the creator VK for an X-Wing Member key and publishes an X-Wing agent message key', async () => {
    const member = await generateRecipientKeyPair()
    const payload = await createVaultProtocolPayload({
      ...scope,
      memberKeyVersion: 2,
      memberKey: { keySuiteId: member.keySuiteId, privateKey: member.privateKey },
      metadata,
    })

    expect(payload.currentKeyEpoch).toEqual({
      vaultKeyVersion: 1, vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1,
    })
    expect(payload.creatorVaultKey.wrappedVaultKey.descriptor).toMatchObject({
      protocolVersion: 2,
      wrapperSuiteId: KEY_WRAPPER_SUITE.active,
      purpose: 1,
      scope,
      resourceRevision: '1',
      wrappedKeyVersion: 1,
      memberKeyGeneration: 1,
      recipientKeyKind: 5,
      recipientKeyVersion: 2,
    })
    // key-wrapper v1 descriptor.absentFields: unselected identifiers and absent fields are omitted, never null.
    expect(payload.creatorVaultKey.wrappedVaultKey.descriptor.scope).toStrictEqual(scope)
    expect(payload.creatorVaultKey.wrappedVaultKey.descriptor).not.toHaveProperty('parentDescriptorHash')
    expect(payload.vaultAgentMessagePublicKey).toMatchObject({
      schemeId: KEY_WRAPPER_SUITE.active, keyKind: 'agentMessage', keyVersion: 1,
    })
    expect(payload.vaultManifestSigningPublicKey).toMatchObject({
      schemeId: 'palladin-ed25519-mldsa65-v1', keyKind: 'manifestSigning', keyVersion: 1,
    })
    expect(payload.vaultManifestSigningPublicKey.encodedPublicKey).toHaveLength(2646)
    const signingPublication = vaultSigningPublication(payload.vaultManifestSigningPublicKey)
    expect(payload.vaultManifestSigningPublicKey.fingerprint).toBe(signingPublicationFingerprint(signingPublication))
    expect(payload.vaultPrivateKeys).toHaveLength(2)

    const vaultKey = await openMemberVaultKey(payload.creatorVaultKey, {
      keySuiteId: member.keySuiteId, keyVersion: 2, privateKey: member.privateKey,
    })
    expect(keyBytes(vaultKey)).toHaveLength(32)
    const signingEnvelope = payload.vaultPrivateKeys.find((envelope) => envelope.descriptor.purpose === 4)!
    expect(signingEnvelope.descriptor.keyVersion).toBe(1)
    const signingPlaintext = await openVaultDerivedEnvelope(signingEnvelope, vaultKey)
    expect(signingPlaintext).toHaveLength(64)
    // The 64-byte hybrid key reproduces the publication; the suite comes from the publication, not the length.
    await expect(openedVaultSigningKey(signingPublication, signingPlaintext)).resolves.toMatchObject({ publication: signingPublication })
    await expect(openedVaultSigningKey({ ...signingPublication, signatureSuiteId: 'palladin-ed25519-v1' }, signingPlaintext))
      .rejects.toThrow('Vault signing key does not match its publication')
  })

  it('refuses a legacy Member key with key-migration-pending instead of sealing to the read-only suite', async () => {
    await expect(createVaultProtocolPayload({
      ...scope,
      memberKeyVersion: 1,
      memberKey: { keySuiteId: KEY_WRAPPER_SUITE.legacy, privateKey: new Uint8Array(32).fill(7) },
      metadata,
    })).rejects.toMatchObject({ code: 'key-migration-pending' })
  })
})
