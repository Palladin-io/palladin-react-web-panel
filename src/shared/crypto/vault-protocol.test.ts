import {
  getCryptoProvider, generateRecipientKeyPair, KEY_WRAPPER_SUITE, ENVELOPE_PURPOSE,
  VAULT_XCHACHA20_POLY1305_V1, deriveVaultSubkey, wipe, sealVaultEnvelope, encodeMemberVaultMetadata,
  KEY_WRAPPER_PURPOSE, RECIPIENT_KEY_KIND, wrapKeyForRecipient,
} from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import { openMemberVaultKey, openVaultProjection, sealMemberVaultMetadata } from './vault-protocol'
import { keyBytes } from '../../test/test-keys'

const organizationId = '00112233-4455-6677-8899-aabbccddeeff'
const vaultId = '11112222-3333-4444-8555-666677778888'
const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const memberScope = { organizationId, vaultId, memberId }

async function wrapForMember(vaultKey: Uint8Array, member: { keySuiteId: string; publicKey: Uint8Array }, keyVersion = 1) {
  return { wrappedVaultKey: await wrapKeyForRecipient(vaultKey, {
    keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, keyVersion, publicKey: member.publicKey,
  }, {
    purpose: KEY_WRAPPER_PURPOSE.memberVaultKey, scope: memberScope,
    resourceRevision: '1', wrappedKeyVersion: 1, memberKeyGeneration: 1,
  }) }
}

describe('openVaultProjection', () => {
  it('authenticates outer scope, unwraps an X-Wing VK and decrypts metadata', async () => {
    const member = await generateRecipientKeyPair()
    const vaultKey = getCryptoProvider().randomBytes(32)
    const memberContract = await wrapForMember(vaultKey, member)
    const descriptor = {
      protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1',
      purpose: ENVELOPE_PURPOSE.memberVaultMetadata,
      scope: { organizationId, vaultId },
      resourceRevision: '1', keyVersion: 1, memberKeyGeneration: 1, binding: {},
    } as const
    const metadataKey = await deriveVaultSubkey(vaultKey, {
      protocolVersion: 2, cryptoSuiteId: VAULT_XCHACHA20_POLY1305_V1,
      purpose: ENVELOPE_PURPOSE.memberVaultMetadata, organizationId,
      vaultId, keyVersion: 1, memberKeyGeneration: 1,
    })
    const envelope = await sealVaultEnvelope(descriptor, encodeMemberVaultMetadata({
      schema: 'palladin.member-vault-metadata.v1', name: 'Personal', description: null,
      icon: null, color: '#AABBCC', grantMode: 'granular',
    }), metadataKey)
    const vault = {
      id: vaultId, organizationId,
      memberKeyGeneration: 1, metadataRevision: '1', currentKeyEpoch: { vaultKeyVersion: 1 }, memberVaultMetadata: envelope,
      memberVaultKey: memberContract,
    }
    const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
    // The outer revision and the session organization are authorities independent of the envelopes.
    await expect(openVaultProjection({ ...vault, metadataRevision: '2' }, memberKey, memberId))
      .rejects.toThrow('metadata revision')
    await expect(openVaultProjection({ ...vault, organizationId: '99999999-9999-4999-8999-999999999999' }, memberKey, memberId))
      .rejects.toThrow('does not match the outer Vault')
    const opened = await openVaultProjection(vault, memberKey, memberId)
    expect(opened.metadata.name).toBe('Personal')
    expect(Array.from(keyBytes(opened.vaultKey)!)).toEqual(Array.from(vaultKey))
    opened.vaultKey.free(); wipe(vaultKey); wipe(metadataKey); wipe(member.privateKey)
  })
})

describe('openMemberVaultKey', () => {
  it('rejects an envelope whose suite differs from the suite the account publishes for this key', async () => {
    const member = await generateRecipientKeyPair()
    const envelope = await wrapForMember(new Uint8Array(32).fill(4), member)
    await expect(openMemberVaultKey(envelope, { keySuiteId: KEY_WRAPPER_SUITE.legacy, keyVersion: 1, privateKey: member.privateKey }))
      .rejects.toMatchObject({ code: 'recipient-mismatch' })
  })
})

describe('sealMemberVaultMetadata', () => {
  it('advances the authenticated revision without exposing metadata', async () => {
    const vaultKey = await getCryptoProvider().randomBytes(32)
    const organizationId = '00112233-4455-6677-8899-aabbccddeeff'
    const vaultId = '11112222-3333-4444-8555-666677778888'
    const descriptor = {
      protocolVersion: 2, cryptoSuiteId: 'palladin-vault-xchacha-v1',
      purpose: ENVELOPE_PURPOSE.memberVaultMetadata, scope: { organizationId, vaultId },
      resourceRevision: '4', keyVersion: 1, memberKeyGeneration: 2, binding: {},
    } as const
    const key = await deriveVaultSubkey(vaultKey, {
      protocolVersion: 2, cryptoSuiteId: VAULT_XCHACHA20_POLY1305_V1,
      purpose: descriptor.purpose, organizationId, vaultId, keyVersion: 1, memberKeyGeneration: 2,
    })
    const current = await sealVaultEnvelope(descriptor, encodeMemberVaultMetadata({
      schema: 'palladin.member-vault-metadata.v1', name: 'Old', description: null,
      icon: null, color: '#AABBCC', grantMode: 'granular',
    }), key)
    const next = await sealMemberVaultMetadata({ id: vaultId, organizationId, memberKeyGeneration: 2 }, current, {
      schema: 'palladin.member-vault-metadata.v1', name: 'New', description: null,
      icon: null, color: '#AABBCC', grantMode: 'granular',
    }, vaultKey)
    expect(next.descriptor.resourceRevision).toBe('5')
    expect(JSON.stringify(next)).not.toContain('New')
    wipe(key); wipe(vaultKey)
  })

  it('rejects a wrapper for another Member key version than the account publishes', async () => {
    const member = await generateRecipientKeyPair()
    const envelope = await wrapForMember(new Uint8Array(32).fill(4), member, 2)
    await expect(openMemberVaultKey(envelope, { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }))
      .rejects.toMatchObject({ code: 'recipient-mismatch' })
  })
})
