import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPasskey, type CanonicalEntryEnvelopes, type MemberSecretV1 } from '@palladin/crypto'
import { fromMemberSecret, type EntryDraft } from '../../shared/crypto/entry-draft'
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
import { useMemberSyncStore } from './sync/member-sync-store'
import { useDeleteEntry } from './use-delete-entry'
import { useImportEntries } from './use-import-entries'
import { useRestoreArchivedEntries } from './use-restore-archived-entries'
import { useUpdateCanonicalEntry } from './use-update-canonical-entry'
import { encryptedVault, memberVault, runHook } from './vault-test-fixtures'

const scope = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  vaultId: '22222222-2222-4222-8222-222222222222',
  entryId: '33333333-3333-4333-8333-333333333333',
}
const { vaultId, entryId } = scope

function passkeySecret(algorithm: -7 | -49): MemberSecretV1 {
  const { content } = createPasskey({ rpId: 'login.example.com', rpName: 'Example', userHandle: 'dXNlci0x', username: 'alice',
    userDisplayName: 'Alice Example', algorithms: [algorithm], createdAt: '2026-12-16T10:20:30.123Z' })
  return {
    schema: 'palladin.member-secret.v1', memberLabel: 'Example', agentLabel: 'Example', discoverable: true,
    description: 'Work account', icon: { kind: 'glyph', value: 'passkey' }, color: '#60A5FA', entryType: 'passkey',
    content: { ...content, fido2Extensions: { hmacSecret: { seed: 'cHJmLXNlY3JldA', nested: [1, null, true] } }, notes: 'first',
      customFields: [{ id: 'custom:55555555-5555-4555-8555-555555555555', label: 'Device', type: 'concealed', value: 'kept' }] },
    agentFieldAccess: {
      memberLabel: 'never', agentLabel: 'discovery', description: 'discovery', icon: 'never', color: 'never', entryType: 'discovery',
      'passkey.credentialId': 'onGrantRuntime', 'passkey.rpId': 'discovery', 'passkey.rpName': 'never',
      'passkey.userHandle': 'onGrantRuntime', 'passkey.username': 'discovery', 'passkey.userDisplayName': 'never',
      'passkey.algorithm': 'onGrantRuntime', 'passkey.privateKey': 'onGrantRuntime', 'passkey.createdAt': 'never',
      'passkey.fido2Extensions': 'never', notes: 'never', 'custom:55555555-5555-4555-8555-555555555555': 'onGrantRuntime',
    },
  }
}

describe.each([['ES256', -7], ['ML-DSA-65', -49]] as const)('a %s passkey Entry', (_name, algorithm) => {
  let secret: MemberSecretV1
  let vaultKey: Awaited<ReturnType<typeof openMemberVaultKey>>
  let detail: Record<string, unknown>

  beforeEach(async () => {
    vi.clearAllMocks()
    const { member, memberVaultKey } = await memberVault(crypto.getRandomValues(new Uint8Array(32)), scope)
    useAuthStore.setState({ privateKey: member.privateKey, memberKeySuiteId: member.keySuiteId as never, memberKeyVersion: 1 })
    vaultKey = await openMemberVaultKey(memberVaultKey as never, { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey })
    const vault = await encryptedVault(scope, vaultKey, memberVaultKey)
    api.getEncryptedVault.mockResolvedValue(vault)
    secret = passkeySecret(algorithm)
    const envelopes = await sealCanonicalEntry({ ...scope, revision: '7', memberIndexRevision: '6', entryKeyRevision: '1',
      entryKeyVersion: 2, agentDiscoveryRevision: '6', vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
    }, secret, vaultKey, await openVaultDiscoveryKey(vault as never, vaultKey), 2)
    detail = { ...scope, id: entryId, state: 'active', currentRevision: '7', memberIndexRevision: '6', currentKeyVersion: 2,
      agentDiscoveryRevisionHighWatermark: '6', deliveryPolicy: 'injectOnly', ...envelopes }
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

  it('keeps every field the editor does not own through a real edit', async () => {
    const previous = fromMemberSecret(await openMemberSecret(detail.entryKey as never, detail.memberSecret as never, vaultKey, {
      ...scope, revision: '7' }))
    const draft: EntryDraft = { memberLabel: 'Renamed', agentLabel: 'Renamed', description: 'Changed', iconReference: 'builtin:cloud',
      color: previous.color, entryType: previous.entryType, content: { ...previous.content, notes: 'second' } as typeof previous.content,
      policy: previous.agentVisibilityPolicy }
    const update = runHook(() => useUpdateCanonicalEntry(vaultId, entryId))
    await act(() => update.current.mutateAsync({ detail: { ...detail, deliveryPolicy: 'standard' } as never, previous, draft }))

    const [, , material] = api.updateCanonicalEntry.mock.calls[0]
    expect(material).toMatchObject({ deliveryPolicy: 'injectOnly', grantEnvelopes: [],
      newEntryKey: { descriptor: { resourceRevision: '1', keyVersion: 3 } } })
    await expect(reopen(material)).resolves.toEqual({ ...secret, memberLabel: 'Renamed', agentLabel: 'Renamed',
      description: 'Changed', icon: { kind: 'glyph', value: 'cloud' }, content: { ...secret.content, notes: 'second' } })
    expect(JSON.stringify(material)).not.toContain((secret.content as { privateKey: string }).privateKey)
  })

  it('is deleted and restored unchanged under a new Entry key', async () => {
    const remove = runHook(() => useDeleteEntry(vaultId))
    await act(() => remove.current.mutateAsync(entryId))
    const deleted = api.deleteEntry.mock.calls[0][2]
    expect(deleted.newEntryKey.descriptor).toMatchObject({ resourceRevision: '1', keyVersion: 3 })
    await expect(reopen(deleted)).resolves.toEqual(secret)

    const restore = runHook(() => useRestoreArchivedEntries(vaultId))
    await act(async () => { await expect(restore.current.mutateAsync([entryId])).resolves.toEqual({ restored: [entryId], failed: [] }) })
    const restored = api.restoreCanonicalEntry.mock.calls[0][2]
    expect(restored.newEntryKey.descriptor).toMatchObject({ resourceRevision: '1', keyVersion: 3 })
    await expect(reopen(restored)).resolves.toEqual(secret)
  })

  it('cannot be granted, approved or replaced by an import', async () => {
    const policy = { queryLimit: 1 }
    const create = runHook(useCreateGrant)
    await act(async () => { await expect(create.current.mutateAsync({ vaultId, entryId, agentId: 'agent', type: 'granular',
      agentPublicKey: 'agent', recipientAgentKeyVersion: 1, agentAccessEpoch: 1, policy, methods: ['inject'] })).rejects.toThrow() })
    expect(api.createGranularGrant).not.toHaveBeenCalled()

    const approve = runHook(useApproveGrant)
    await act(async () => { await expect(approve.current.mutateAsync({ grantId: 'grant', vaultId, entryId, agentId: 'agent',
      type: 'granular', policy, methods: ['inject'], fieldIds: ['passkey.privateKey'], reviewedEntryRevision: '7',
      requestedMethods: 4 })).rejects.toThrow() })
    expect(api.approveGrant).not.toHaveBeenCalled()

    const overwrite = runHook(useImportEntries)
    await act(async () => { await expect(overwrite.current.mutateAsync({ vaultId, format: 'palladin-json', creates: [],
      overwrites: [{ entryId, entry: { label: 'Example', type: 1, username: 'alice', password: 'replacement' } }] }))
      .resolves.toMatchObject({ updatedCount: 0, failed: [{ reasonKey: 'typeMismatch' }] }) })
    expect(api.updateCanonicalEntry).not.toHaveBeenCalled()
  })
})
