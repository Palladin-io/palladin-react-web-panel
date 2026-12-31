import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEntryShareSnapshot, encodeMemberSecret, listGrantableFields, parseMemberSecret, projectAgentDiscovery,
  type CanonicalEntryEnvelopes,
} from '@palladin/crypto'
import { allowedAgentFieldAccess, fromMemberSecret, toMemberSecret, type EntryDraft } from '../../shared/crypto/entry-draft'
import { entryShareCopySecret, missingEntryShareCopyFields } from '../../shared/crypto/entry-share-copy'
import { openMemberIndex, openMemberSecret, sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { openMemberVaultKey, openVaultDiscoveryKey } from '../../shared/crypto/vault-protocol'

const api = vi.hoisted(() => ({
  getCanonicalEntry: vi.fn(), deleteEntry: vi.fn(), restoreCanonicalEntry: vi.fn(), updateCanonicalEntry: vi.fn(),
  getEncryptedVault: vi.fn(), getAgent: vi.fn(), approveGrant: vi.fn(), createGranularGrant: vi.fn(),
}))
vi.mock('./api/vault-api', async (original) => ({ ...await original<object>(),
  getCanonicalEntry: api.getCanonicalEntry, deleteEntry: api.deleteEntry,
  restoreCanonicalEntry: api.restoreCanonicalEntry, updateCanonicalEntry: api.updateCanonicalEntry,
}))
vi.mock('./sync/member-sync-api', async (original) => ({ ...await original<object>(), getEncryptedVault: api.getEncryptedVault }))
vi.mock('../agents', () => ({ getAgent: api.getAgent }))
vi.mock('../grants/api/pending-grants-api', async (original) => ({ ...await original<object>(), approveGrant: api.approveGrant }))
vi.mock('../grants/api/org-grants-api', async (original) => ({ ...await original<object>(),
  createGranularGrant: api.createGranularGrant, getOrgGrants: async () => ({ items: [], nextCursor: null }),
}))

import { useAuthStore } from '../auth'
import { useApproveGrant } from '../grants/use-approve-grant'
import { useCreateGrant } from '../grants/use-create-grant'
import { ungrantableEntryType, useMemberSyncStore } from './sync/member-sync-store'
import { ENTRY_TYPE_BANK_ACCOUNT, type EntryPlaintext } from './types'
import { useDeleteEntry } from './use-delete-entry'
import { useImportEntries } from './use-import-entries'
import { useRestoreArchivedEntries } from './use-restore-archived-entries'
import { useUpdateCanonicalEntry } from './use-update-canonical-entry'
import { bankAccountSecret, encryptedVault, memberVault, runHook } from './vault-test-fixtures'

const scope = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  vaultId: '22222222-2222-4222-8222-222222222222',
  entryId: '33333333-3333-4333-8333-333333333333',
}
const { vaultId, entryId } = scope
const secret = bankAccountSecret()

describe('a bank account Entry', () => {
  let vaultKey: Awaited<ReturnType<typeof openMemberVaultKey>>
  let detail: Record<string, unknown>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { member, memberVaultKey } = await memberVault(crypto.getRandomValues(new Uint8Array(32)), scope)
    useAuthStore.setState({ privateKey: member.privateKey, memberKeySuiteId: member.keySuiteId as never, memberKeyVersion: 1 })
    vaultKey = await openMemberVaultKey(memberVaultKey as never, { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey })
    const vault = await encryptedVault(scope, vaultKey, memberVaultKey)
    api.getEncryptedVault.mockResolvedValue(vault)
    const envelopes = await sealCanonicalEntry({ ...scope, revision: '7', memberIndexRevision: '6', entryKeyRevision: '1',
      entryKeyVersion: 2, vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
    }, secret, vaultKey, await openVaultDiscoveryKey(vault as never, vaultKey), 2)
    detail = { ...scope, id: entryId, state: 'active', currentRevision: '7', memberIndexRevision: '6', currentKeyVersion: 2,
      agentDiscoveryRevisionHighWatermark: '0', deliveryPolicy: 'injectOnly', ...envelopes }
    api.getCanonicalEntry.mockResolvedValue(detail)
    api.getAgent.mockResolvedValue({ publicKey: 'agent', recipientKeyVersion: 1, accessEpoch: 1 })
    api.deleteEntry.mockResolvedValue({ currentRevision: '8' })
    api.restoreCanonicalEntry.mockResolvedValue({ currentRevision: '8' })
    api.updateCanonicalEntry.mockResolvedValue({ currentRevision: '8' })
    useMemberSyncStore.setState({ vaults: new Map([[vaultId, {
      vaultId, status: 'ready', metadata: { name: 'Vault' }, entries: new Map([[entryId, {
        entryId, state: 'active', updatedAt: '', currentRevision: '7', memberIndexRevision: '6', currentKeyVersion: 2, corrupt: false,
        payload: await openMemberIndex(envelopes.entryKey, envelopes.memberIndex, vaultKey, { ...scope, revision: '6' }),
      }]]),
    }]]) as never })
  })

  type Material = { newEntryKey: CanonicalEntryEnvelopes['entryKey']; memberSecret: CanonicalEntryEnvelopes['memberSecret'] }
  const reopen = (material: Material) =>
    openMemberSecret(material.newEntryKey, material.memberSecret, vaultKey, { ...scope, revision: '8' })

  it('lists only the masked IBAN', () => {
    const payload = useMemberSyncStore.getState().vaults.get(vaultId)!.entries.get(entryId)!.payload!
    expect(payload).toMatchObject({ entryType: 'bankAccount', username: 'PL61 •••• 2874', urlDomain: null })
    expect(JSON.stringify(payload)).not.toContain('10901014')
    expect(ungrantableEntryType(useMemberSyncStore.getState().vaults, vaultId, entryId)).toBe('bankAccount')
  })

  it('stores a cleared optional field as null and stays hidden from Agents', async () => {
    const previous = fromMemberSecret(await openMemberSecret(detail.entryKey as never, detail.memberSecret as never, vaultKey, {
      ...scope, revision: '7' }))
    const draft: EntryDraft = { memberLabel: 'Renamed', agentLabel: 'Renamed', description: previous.description,
      iconReference: previous.iconReference, color: previous.color, entryType: previous.entryType,
      content: { ...previous.content, bankName: undefined, bic: undefined, notes: undefined } as EntryPlaintext,
      policy: { discoverable: true, fields: { agentLabel: 'discovery', iban: 'onGrantValue' } } }
    const update = runHook(() => useUpdateCanonicalEntry(vaultId, entryId))
    await act(() => update.current.mutateAsync({ detail: detail as never, previous, draft }))

    const [, , material] = api.updateCanonicalEntry.mock.calls[0]
    expect(material).toMatchObject({ deliveryPolicy: 'injectOnly', grantEnvelopes: [], agentDiscoveryChanged: false })
    expect(material).not.toHaveProperty('agentDiscovery')
    await expect(reopen(material)).resolves.toEqual({ ...secret, memberLabel: 'Renamed',
      content: { ...secret.content, bankName: null, bic: null, notes: null } })
  })

  it('is deleted and restored unchanged', async () => {
    const remove = runHook(() => useDeleteEntry(vaultId))
    await act(() => remove.current.mutateAsync(entryId))
    await expect(reopen(api.deleteEntry.mock.calls[0][2])).resolves.toEqual(secret)

    const restore = runHook(() => useRestoreArchivedEntries(vaultId))
    await act(async () => { await expect(restore.current.mutateAsync([entryId])).resolves.toEqual({ restored: [entryId], failed: [] }) })
    await expect(reopen(api.restoreCanonicalEntry.mock.calls[0][2])).resolves.toEqual(secret)
  })

  it('cannot be granted, approved or turned into another type by an import', async () => {
    const policy = { queryLimit: 1 }
    const create = runHook(useCreateGrant)
    await act(async () => { await expect(create.current.mutateAsync({ vaultId, entryId, agentId: 'agent', type: 'granular',
      agentPublicKey: 'agent', recipientAgentKeyVersion: 1, agentAccessEpoch: 1, policy, methods: ['inject'] })).rejects.toThrow() })
    expect(api.createGranularGrant).not.toHaveBeenCalled()

    const approve = runHook(useApproveGrant)
    await act(async () => { await expect(approve.current.mutateAsync({ grantId: 'grant', vaultId, entryId, agentId: 'agent',
      type: 'granular', policy, methods: ['inject'], fieldIds: ['bankAccount.iban'], reviewedEntryRevision: '7',
      requestedMethods: 4 })).rejects.toThrow() })
    expect(api.approveGrant).not.toHaveBeenCalled()

    const overwrite = runHook(useImportEntries)
    await act(async () => { await expect(overwrite.current.mutateAsync({ vaultId, format: 'palladin-json', creates: [],
      overwrites: [{ entryId, entry: { label: 'Example', type: 1, username: 'alice', password: 'replacement' } }] }))
      .resolves.toMatchObject({ updatedCount: 0, failed: [{ reasonKey: 'typeMismatch' }] }) })
    expect(api.updateCanonicalEntry).not.toHaveBeenCalled()
  })

  it('is replaced by an imported bank account', async () => {
    const overwrite = runHook(useImportEntries)
    await act(async () => { await expect(overwrite.current.mutateAsync({ vaultId, format: 'palladin-json', creates: [],
      overwrites: [{ entryId, entry: { label: 'Imported', type: ENTRY_TYPE_BANK_ACCOUNT, iban: 'PL61109010140000071219812874' } }] }))
      .resolves.toMatchObject({ updatedCount: 1, failed: [] }) })
    await expect(reopen(api.updateCanonicalEntry.mock.calls[0][2])).resolves.toMatchObject({
      memberLabel: 'Imported', agentLabel: null, discoverable: false, content: { bankName: null } })
  })
})

describe('the bank account Agent policy', () => {
  it('exposes no field, whatever policy the writer asks for', () => {
    const written = toMemberSecret({ label: 'Main', agentLabel: 'Main', description: 'Rent', type: ENTRY_TYPE_BANK_ACCOUNT,
      payload: { type: ENTRY_TYPE_BANK_ACCOUNT, iban: 'PL61109010140000071219812874',
        fields: [{ id: '55555555-5555-4555-8555-555555555555', label: 'PIN', type: 'concealed', value: '1' }] },
      policy: { discoverable: true, fields: { agentLabel: 'discovery', description: 'discovery', iban: 'onGrantValue', 'custom:55555555-5555-4555-8555-555555555555': 'onGrantValue' } } })
    expect(parseMemberSecret(encodeMemberSecret(written))).toEqual(written)
    expect(new Set(Object.values(written.agentFieldAccess))).toEqual(new Set(['never']))
    expect(projectAgentDiscovery(written)).toBeNull()
    expect(listGrantableFields(written)).toEqual([])
    for (const id of ['agentLabel', 'description', 'iban', 'notes', 'custom:pin']) {
      expect(allowedAgentFieldAccess(ENTRY_TYPE_BANK_ACCOUNT, id, 'text')).toEqual(['never'])
    }
  })
})

describe('a shared bank account', () => {
  it('becomes an independent copy hidden from Agents', () => {
    const copy = entryShareCopySecret(createEntryShareSnapshot(secret), { title: 'Copy', additions: {} })
    expect(copy).toMatchObject({ memberLabel: 'Copy', agentLabel: null, discoverable: false, content: {
      iban: 'PL61109010140000071219812874', accountHolder: 'Ada Lovelace', bankName: 'Example Bank', bic: 'WBKPPLPP' } })
  })

  it('asks for a missing IBAN and stores it compact', () => {
    const snapshot = { schema: 'palladin.entry-share.v1' as const, title: 'Account', entryType: 'bankAccount' as const,
      fields: [{ id: 'bankAccount.bankName', label: '', type: 'text' as const, value: 'Example Bank' }] }
    expect(missingEntryShareCopyFields(snapshot)).toEqual(['bankAccount.iban'])
    expect(() => entryShareCopySecret(snapshot, { title: 'Copy', additions: { 'bankAccount.iban': 'PL61' } })).toThrow()
    expect(entryShareCopySecret(snapshot, { title: 'Copy', additions: { 'bankAccount.iban': 'pl61 1090 1014 0000 0712 1981 2874' } }))
      .toMatchObject({ content: { iban: 'PL61109010140000071219812874' } })
  })
})
