import {
  createVaultProtocolPayload, generateRecipientKeyPairHandle, KEY_WRAPPER_PURPOSE, KEY_WRAPPER_SUITE,
  openMemberVaultMetadata, RECIPIENT_KEY_KIND, wrapKeyForRecipient, type SecretKeyHandle,
} from '@palladin/crypto'
import { describe, expect, it } from 'vitest'
import { openMemberVaultKey, openVaultProjection, sealMemberVaultMetadata } from './vault-protocol'

const organizationId = '00112233-4455-6677-8899-aabbccddeeff'
const vaultId = '11112222-3333-4444-8555-666677778888'
const memberId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const metadata = {
  schema: 'palladin.member-vault-metadata.v1', name: 'Personal', description: null,
  icon: null, color: '#AABBCC', grantMode: 'granular',
} as const

async function createdVault() {
  const member = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
  const payload = await createVaultProtocolPayload({ vaultId, organizationId, memberId, memberKeyVersion: 1, memberKey, metadata })
  const vault = {
    id: vaultId, organizationId, memberKeyGeneration: 1,
    metadataRevision: payload.memberVaultMetadata.descriptor.resourceRevision,
    currentKeyEpoch: payload.currentKeyEpoch, memberVaultMetadata: payload.memberVaultMetadata,
    memberVaultKey: payload.creatorVaultKey,
  }
  return { member, memberKey, vault }
}

async function wrapForMember(vaultKey: SecretKeyHandle, member: { keySuiteId: string; publicKey: Uint8Array }, keyVersion = 1) {
  return { wrappedVaultKey: await wrapKeyForRecipient(vaultKey, {
    keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, keyVersion, publicKey: member.publicKey,
  }, {
    purpose: KEY_WRAPPER_PURPOSE.memberVaultKey, scope: { organizationId, vaultId, memberId },
    resourceRevision: '1', wrappedKeyVersion: 1, memberKeyGeneration: 1,
  }) }
}

describe('openVaultProjection', () => {
  it('authenticates outer scope, unwraps an X-Wing VK and decrypts metadata', async () => {
    const { memberKey, vault } = await createdVault()
    // The outer revision and the session organization are authorities independent of the envelopes.
    await expect(openVaultProjection({ ...vault, metadataRevision: '2' }, memberKey, memberId))
      .rejects.toThrow('metadata revision')
    await expect(openVaultProjection({ ...vault, organizationId: '99999999-9999-4999-8999-999999999999' }, memberKey, memberId))
      .rejects.toThrow('does not match the outer Vault')
    const opened = await openVaultProjection(vault, memberKey, memberId)
    expect(opened.metadata.name).toBe('Personal')
    expect(opened.vaultKey.kind).toBe('vault-key')
    opened.vaultKey.free(); memberKey.privateKey.free()
  })
})

describe('openMemberVaultKey', () => {
  it('rejects an envelope whose suite differs from the suite the account publishes for this key', async () => {
    const { memberKey, vault } = await createdVault()
    await expect(openMemberVaultKey(vault.memberVaultKey, { ...memberKey, keySuiteId: KEY_WRAPPER_SUITE.legacy }))
      .rejects.toMatchObject({ code: 'recipient-mismatch' })
    memberKey.privateKey.free()
  })

  it('rejects a wrapper for another Member key version than the account publishes', async () => {
    const { memberKey, vault } = await createdVault()
    const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKey)
    const other = await generateRecipientKeyPairHandle()
    const envelope = await wrapForMember(vaultKey, other, 2)
    await expect(openMemberVaultKey(envelope, { keySuiteId: other.keySuiteId, keyVersion: 1, privateKey: other.privateKey }))
      .rejects.toMatchObject({ code: 'recipient-mismatch' })
    vaultKey.free(); other.privateKey.free(); memberKey.privateKey.free()
  })
})

describe('sealMemberVaultMetadata', () => {
  it('advances the authenticated revision without exposing metadata', async () => {
    const { memberKey, vault } = await createdVault()
    const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKey)
    const next = await sealMemberVaultMetadata(vault, vault.memberVaultMetadata, { ...metadata, name: 'New' }, vaultKey)
    expect(next.descriptor.resourceRevision).toBe((BigInt(vault.metadataRevision) + 1n).toString())
    expect(JSON.stringify(next)).not.toContain('New')
    expect((await openMemberVaultMetadata({ ...vault, memberVaultMetadata: next, metadataRevision: next.descriptor.resourceRevision },
      vaultKey)).name).toBe('New')
    vaultKey.free(); memberKey.privateKey.free()
  })
})
