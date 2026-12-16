import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sealEntryPlaintexts, sealXWingPackageWithRandomness } from '@palladin/crypto-testing'
import {
  concatBytes, encodeKeyWrapperContext, encodeUtf8, ENVELOPE_PURPOSE, generateRecipientKeyPairHandle, RECIPIENT_KEY_KIND,
  recipientFingerprint, sealVaultDerivedEnvelope, sha256Digest, toBase64Url, type CanonicalEntryEnvelopes,
} from '@palladin/crypto'
import { openMemberIndex } from '../../shared/crypto/entry-protocol'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'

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
import { openCurrentMemberEntrySecret } from './sync/current-member-entry-reader'
import type { MemberSyncCache } from './sync/member-sync-cache'
import { useMemberSyncStore } from './sync/member-sync-store'
import { useDeleteEntry } from './use-delete-entry'
import { useImportEntries } from './use-import-entries'
import { useRestoreArchivedEntries } from './use-restore-archived-entries'

const organizationId = '11111111-1111-4111-8111-111111111111'
const vaultId = '22222222-2222-4222-8222-222222222222'
const entryId = '33333333-3333-4333-8333-333333333333'
const scope = { organizationId, vaultId, entryId }
const index = {
  schema: 'palladin.member-index.v1', entryType: 'futureType', memberLabel: 'Future entry', description: null,
  icon: null, color: null, username: 'alice', urlDomain: 'example.com', customIndex: [],
}
const secret = { entryType: 'futureType', futureField: 'future-secret' }

type Envelopes = Omit<CanonicalEntryEnvelopes, 'agentDiscovery'>
function seal(vaultKey: Uint8Array, target = scope): Envelopes {
  return sealEntryPlaintexts({
    ...target, revision: '7', memberIndexRevision: '6', entryKeyRevision: '1', entryKeyVersion: 2,
    vaultKeyVersion: 1, vdkVersion: 1, memberKeyGeneration: 1,
  }, { memberIndex: index, memberSecret: secret }, vaultKey)
}

/** The Vault key wrapped for the Member; its bytes are known only to the test that seals future plaintext. */
async function memberVault(vaultKey: Uint8Array) {
  const member = await generateRecipientKeyPairHandle()
  const descriptor = {
    protocolVersion: 2, wrapperSuiteId: member.keySuiteId, purpose: 1,
    scope: { organizationId, vaultId, memberId: '44444444-4444-4444-8444-444444444444' },
    resourceRevision: '1', wrappedKeyVersion: 1, memberKeyGeneration: 1,
    recipientKeyKind: RECIPIENT_KEY_KIND.memberEncryption, recipientKeyVersion: 1,
    recipientFingerprint: recipientFingerprint({
      keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, publicKey: member.publicKey }),
  }
  const contextHash = sha256Digest(concatBytes(encodeUtf8('PLDNX2CTX'), encodeKeyWrapperContext(descriptor as never)))
  return { member, memberVaultKey: { wrappedVaultKey: { descriptor, encodedSealedKeyPackage: toBase64Url(
    sealXWingPackageWithRandomness(vaultKey, member.publicKey, contextHash, crypto.getRandomValues(new Uint8Array(64)))) } } }
}

function run<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(hook, { wrapper }).result
}

describe('an Entry of a type added by a newer client', () => {
  const vaultKeyBytes = crypto.getRandomValues(new Uint8Array(32))
  let envelopes: Envelopes
  let vaultKey: Awaited<ReturnType<typeof openMemberVaultKey>>
  let memberKey: { keySuiteId: string; keyVersion: number; privateKey: NonNullable<ReturnType<typeof useAuthStore.getState>['privateKey']> }

  beforeEach(async () => {
    vi.clearAllMocks()
    const { member, memberVaultKey } = await memberVault(vaultKeyBytes)
    memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
    useAuthStore.setState({ privateKey: member.privateKey, memberKeySuiteId: member.keySuiteId as never, memberKeyVersion: 1 })
    vaultKey = await openMemberVaultKey(memberVaultKey as never, memberKey)
    envelopes = seal(vaultKeyBytes)
    api.getEncryptedVault.mockResolvedValue({
      id: vaultId, organizationId, memberVaultKey, memberKeyGeneration: 1, currentKeyEpoch: { vaultKeyVersion: 1, vdkVersion: 1 },
      discoveryKey: await sealVaultDerivedEnvelope(vaultKey, {
        protocolVersion: 2, cryptoSuiteId: envelopes.entryKey.descriptor.cryptoSuiteId, purpose: ENVELOPE_PURPOSE.vaultDiscoveryKeyByVk,
        scope: { organizationId, vaultId }, resourceRevision: '1', keyVersion: 1, memberKeyGeneration: 1,
        binding: { wrappingVaultKeyVersion: 1 },
      }, crypto.getRandomValues(new Uint8Array(32))),
    })
    api.getCanonicalEntry.mockResolvedValue({
      ...scope, id: entryId, state: 'active', currentRevision: '7', memberIndexRevision: '6', currentKeyVersion: 2,
      agentDiscoveryRevisionHighWatermark: '0', deliveryPolicy: 'standard', ...envelopes,
    })
    api.getAgent.mockResolvedValue({ publicKey: 'agent', recipientKeyVersion: 1, accessEpoch: 1 })
    api.deleteEntry.mockResolvedValue({ currentRevision: '8' })
    useMemberSyncStore.setState({ vaults: new Map([[vaultId, {
      vaultId, status: 'ready', metadata: { name: 'Vault' }, entries: new Map([[entryId, {
        entryId, state: 'active', updatedAt: '', currentRevision: '7', memberIndexRevision: '6', currentKeyVersion: 2, corrupt: false,
        payload: await openMemberIndex(envelopes.entryKey, envelopes.memberIndex, vaultKey, { ...scope, revision: '6' }),
      }]]),
    }]]) as never })
  })

  it('lists as unsupported, while a tampered or foreign index is still rejected', async () => {
    expect(useMemberSyncStore.getState().vaults.get(vaultId)!.entries.get(entryId)!.payload)
      .toMatchObject({ entryType: 'unsupported', memberLabel: 'Future entry' })
    const foreign = seal(vaultKeyBytes, { ...scope, entryId: '55555555-5555-4555-8555-555555555555' })
    const open = (entryKey: Envelopes['entryKey'], memberIndex: Envelopes['memberIndex']) =>
      openMemberIndex(entryKey, memberIndex, vaultKey, { ...scope, revision: '6' })
    await expect(open(foreign.entryKey, foreign.memberIndex)).rejects.toThrow()
    await expect(open(envelopes.entryKey, seal(vaultKeyBytes).memberIndex)).rejects.toThrow()
  })

  it('moves to Recently Deleted resealed, without exposing its content', async () => {
    const result = run(() => useDeleteEntry(vaultId))
    await act(() => result.current.mutateAsync(entryId))
    const [, , material] = api.deleteEntry.mock.calls[0]
    expect(material).toMatchObject({ baseRevision: '7',
      newEntryKey: { descriptor: { keyVersion: 3 } },
      memberSecret: { descriptor: { resourceRevision: '8', binding: { operation: 5 } } } })
    expect(JSON.stringify(material)).not.toContain('future')
    await expect(openMemberIndex(material.newEntryKey, material.memberIndex, vaultKey, { ...scope, revision: '8' }))
      .resolves.toMatchObject({ entryType: 'unsupported', memberLabel: 'Future entry', username: 'alice' })
    expect(useMemberSyncStore.getState().vaults.get(vaultId)!.entries.get(entryId))
      .toMatchObject({ state: 'deleted', currentRevision: '8', currentKeyVersion: 3 })
  })

  it('is not deleted from a changed head, a swapped envelope or an ended session', async () => {
    const detail = await api.getCanonicalEntry()
    const result = run(() => useDeleteEntry(vaultId))
    const refuse = () => act(async () => { await expect(result.current.mutateAsync(entryId)).rejects.toThrow() })
    api.getCanonicalEntry.mockResolvedValueOnce({ ...detail, currentRevision: '8' })
    await refuse()
    api.getCanonicalEntry.mockResolvedValueOnce({ ...detail, memberSecret: seal(vaultKeyBytes).memberSecret })
    await refuse()
    api.getCanonicalEntry.mockImplementationOnce(async () => {
      useAuthStore.setState({ privateKey: (await generateRecipientKeyPairHandle()).privateKey })
      return detail
    })
    await refuse()
    expect(api.deleteEntry).not.toHaveBeenCalled()
  })

  it('never reads its secret and keeps the healthy ciphertext cache', async () => {
    const cache = { readActiveItem: vi.fn(), removeActiveGeneration: vi.fn() }
    await expect(openCurrentMemberEntrySecret({ userId: 'user', vaultId, entryId, expectedRevision: '7',
      expectedKeyVersion: 2, memberPrivateKey: memberKey.privateKey }, cache as unknown as MemberSyncCache)).rejects.toThrow('not supported')
    expect(cache.readActiveItem).not.toHaveBeenCalled()
    expect(cache.removeActiveGeneration).not.toHaveBeenCalled()
  })

  it('cannot be granted, approved, restored or overwritten', async () => {
    const policy = { queryLimit: 1 }
    const create = run(useCreateGrant)
    await act(async () => { await expect(create.current.mutateAsync({ vaultId, entryId, agentId: 'agent', type: 'granular',
      agentPublicKey: 'agent', recipientAgentKeyVersion: 1, agentAccessEpoch: 1, policy, methods: ['get'] })).rejects.toThrow('does not match its schema') })
    expect(api.createGranularGrant).not.toHaveBeenCalled()

    const approve = run(useApproveGrant)
    await act(async () => { await expect(approve.current.mutateAsync({ grantId: 'grant', vaultId, entryId, agentId: 'agent',
      type: 'granular', policy, methods: ['get'], fieldIds: ['credential.password'], reviewedEntryRevision: '7',
      requestedMethods: 1 })).rejects.toThrow('does not match its schema') })
    expect(api.approveGrant).not.toHaveBeenCalled()

    const restore = run(() => useRestoreArchivedEntries(vaultId))
    await act(async () => { await expect(restore.current.mutateAsync([entryId])).resolves.toEqual({ restored: [], failed: [entryId] }) })
    expect(api.restoreCanonicalEntry).not.toHaveBeenCalled()

    const overwrite = run(useImportEntries)
    await act(async () => { await expect(overwrite.current.mutateAsync({ vaultId, format: 'palladin-json', creates: [],
      overwrites: [{ entryId, entry: { label: 'Future entry', type: 0, value: 'replacement' } }] }))
      .resolves.toMatchObject({ updatedCount: 0, failed: [{ reasonKey: 'typeMismatch' }] }) })
    expect(api.updateCanonicalEntry).not.toHaveBeenCalled()
  })
})
