import 'fake-indexeddb/auto'
import {
  createVaultProtocolPayload, generateRecipientKeyPairHandle, KEY_WRAPPER_PURPOSE, openMemberVaultKeyHandle, RECIPIENT_KEY_KIND,
  wrapKeyForRecipient,
} from '@palladin/crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptedVault, runHook } from '../vault-test-fixtures'

const api = vi.hoisted(() => ({ getEncryptedVault: vi.fn(), createEntry: vi.fn(), issueEntryCreationChallenge: vi.fn() }))
vi.mock('./member-sync-api', async (original) => ({ ...await original<object>(), getEncryptedVault: api.getEncryptedVault }))
vi.mock('../api/vault-api', async (original) => ({
  ...await original<object>(), createEntry: api.createEntry, issueEntryCreationChallenge: api.issueEntryCreationChallenge,
}))

import { runAccountRemovalCleanups, runClientProfileCleanups } from '../../../shared/lib/client-profile-cleanup'
import { defaultAgentVisibilityPolicy } from '../../../shared/crypto/entry-draft'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { useAuthStore } from '../../auth'
import { ENTRY_TYPE_KEY } from '../types'
import { useCreateEntry } from '../use-create-entry'
import type { EncryptedVaultSummary } from './member-sync-api'
import { IndexedDbMemberSyncCache, memberSyncCache } from './member-sync-cache'
import { MemberSyncEngine } from './member-sync-engine'
import { useMemberSyncStore } from './member-sync-store'

const organizationId = '11111111-1111-4111-8111-111111111111'
const memberId = '33333333-3333-4333-8333-333333333333'

/** A Vault whose member keeps one key pair, answered by the server at any epoch it ever had. */
async function rotatedVault() {
  const vaultId = crypto.randomUUID()
  const scope = { organizationId, vaultId }
  const member = await generateRecipientKeyPairHandle()
  const memberKey = { keySuiteId: member.keySuiteId, keyVersion: 1, privateKey: member.privateKey }
  const metadata = {
    schema: 'palladin.member-vault-metadata.v1', name: 'Fixture', description: null, icon: null, color: null, grantMode: 'granular',
  } as const
  async function at(vaultKeyVersion: number, memberKeyGeneration: number) {
    const created = await createVaultProtocolPayload({ ...scope, memberId, memberKeyVersion: 1, memberKey, metadata })
    const vaultKey = await openMemberVaultKeyHandle(created.creatorVaultKey, memberKey)
    const memberVaultKey = { wrappedVaultKey: await wrapKeyForRecipient(vaultKey, {
      keySuiteId: member.keySuiteId, keyKind: RECIPIENT_KEY_KIND.memberEncryption, keyVersion: 1, publicKey: member.publicKey,
    }, {
      purpose: KEY_WRAPPER_PURPOSE.memberVaultKey, scope: { ...scope, memberId },
      resourceRevision: String(vaultKeyVersion), wrappedKeyVersion: vaultKeyVersion, memberKeyGeneration,
    }) }
    return {
      ...await encryptedVault(scope, vaultKey, memberVaultKey), memberKeyGeneration,
      memberVaultMetadata: created.memberVaultMetadata, metadataRevision: created.memberVaultMetadata.descriptor.resourceRevision,
      currentKeyEpoch: { vaultKeyVersion, vdkVersion: 1, agentMessageKeyVersion: 1, manifestSigningKeyVersion: 1 },
      memberSequence: '0', entryCount: 0,
    } as unknown as EncryptedVaultSummary
  }
  return { vaultId, memberKey, retired: await at(1, 1), current: await at(2, 2), lowerGeneration: await at(3, 1) }
}

describe('Vault key epoch floor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useMemberSyncStore.getState().clear()
  })

  it('refuses a wrapper below the highest epoch this device opened, also after sign-out, until the account is removed', async () => {
    const { memberKey, retired, current, lowerGeneration } = await rotatedVault()
    ;(await openMemberVaultKey(retired.memberVaultKey as never, memberKey)).free()
    ;(await openMemberVaultKey(current.memberVaultKey as never, memberKey)).free()

    await expect(openMemberVaultKey(retired.memberVaultKey as never, memberKey)).rejects.toThrow('epoch rollback')
    await expect(openMemberVaultKey(lowerGeneration.memberVaultKey as never, memberKey)).rejects.toThrow('epoch rollback')
    ;(await openMemberVaultKey(current.memberVaultKey as never, memberKey)).free()

    await runClientProfileCleanups(memberId)
    await expect(openMemberVaultKey(retired.memberVaultKey as never, memberKey)).rejects.toThrow('epoch rollback')
    await runAccountRemovalCleanups(memberId)
    ;(await openMemberVaultKey(retired.memberVaultKey as never, memberKey)).free()
  })

  it('reads the floor again after a reload and raises it only by a wrapper that opens', async () => {
    const { vaultId, memberKey, retired, current } = await rotatedVault()
    const other = await generateRecipientKeyPairHandle()
    await expect(openMemberVaultKey(current.memberVaultKey as never, { ...memberKey, privateKey: other.privateKey })).rejects.toThrow()
    ;(await openMemberVaultKey(retired.memberVaultKey as never, memberKey)).free()
    ;(await openMemberVaultKey(current.memberVaultKey as never, memberKey)).free()

    const reloaded = new IndexedDbMemberSyncCache()
    await expect(reloaded.raiseVaultKeyEpochFloor(memberId, vaultId, { vaultKeyVersion: 1, memberKeyGeneration: 1 })).resolves.toBe(false)
  })

  it('does not seal a new Entry under a replayed earlier epoch', async () => {
    const { vaultId, memberKey, retired, current } = await rotatedVault()
    useAuthStore.setState({
      userId: memberId, privateKey: memberKey.privateKey, memberKeySuiteId: memberKey.keySuiteId, memberKeyVersion: 1, isVaultLocked: false,
    } as never)
    api.issueEntryCreationChallenge.mockImplementation(async () => ({ entryId: crypto.randomUUID(), expiresAt: '2027-01-02T00:00:00Z' }))
    api.createEntry.mockResolvedValue({ id: 'entry', currentRevision: '1' })
    const create = () => runHook(() => useCreateEntry()).current.mutateAsync({
      vaultId, label: 'Key', agentLabel: 'Key', type: ENTRY_TYPE_KEY, payload: { type: ENTRY_TYPE_KEY, value: 'synthetic' },
      policy: defaultAgentVisibilityPolicy(ENTRY_TYPE_KEY),
    })

    api.getEncryptedVault.mockResolvedValue(current)
    await create()
    expect(api.createEntry).toHaveBeenCalledOnce()
    api.getEncryptedVault.mockResolvedValue(retired)
    await expect(create()).rejects.toThrow('epoch rollback')
    expect(api.createEntry).toHaveBeenCalledOnce()
  })

  it('fails a Vault listed at an earlier epoch instead of rebuilding it from the server snapshot', async () => {
    const { memberKey, retired, current } = await rotatedVault()
    ;(await openMemberVaultKey(current.memberVaultKey as never, memberKey)).free()
    useAuthStore.setState({
      userId: memberId, privateKey: memberKey.privateKey, memberKeySuiteId: memberKey.keySuiteId, memberKeyVersion: 1,
      accessToken: `h.${btoa(JSON.stringify({ sub: memberId, org_id: organizationId }))}.s`,
    } as never)
    const snapshot = vi.fn(async () => { throw new Error('snapshot requested') })
    const engine = new MemberSyncEngine(memberSyncCache!, { listVaults: async () => [retired], snapshot, delta: vi.fn() })

    await engine.synchronize(memberId, memberKey.privateKey, new AbortController().signal)

    expect(snapshot).not.toHaveBeenCalled()
    expect(useMemberSyncStore.getState().vaults.get(retired.id)).toMatchObject({ failureKind: 'metadata' })
  })
})
