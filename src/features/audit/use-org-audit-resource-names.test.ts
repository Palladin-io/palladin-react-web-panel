import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMemberSyncStore, type MemberIndexRecord } from '../vaults/sync/member-sync-store'
import { useOrgAuditResourceNames } from './use-org-audit-resource-names'

const vaultId = '22222222-2222-4222-8222-222222222222'
const firstX = '33333333-3333-4333-8333-333333333333'
const secondX = '44444444-4444-4444-8444-444444444444'
const deleted = '55555555-5555-4555-8555-555555555555'
const occurredAt = '2026-11-20T10:00:00Z'

function record(entryId: string, username: string, updatedAt: string): MemberIndexRecord {
  return {
    entryId, state: 'active', updatedAt, currentRevision: '1', memberIndexRevision: '1', currentKeyVersion: 1,
    payload: { memberLabel: 'X', entryType: 1, username, urlDomain: 'x.com', searchFields: [] },
    corrupt: false,
  }
}

beforeEach(() => {
  useMemberSyncStore.getState().clear()
  useMemberSyncStore.getState().publishVault({
    vaultId,
    metadata: { name: 'Personal' },
    structure: { isDefault: false, createdAt: occurredAt, updatedAt: occurredAt, memberCount: 1, entryCount: 2, activeGrantCount: 0 },
    entries: new Map([
      [firstX, record(firstX, 'synthetic_one', '2026-11-01T00:00:00Z')],
      [secondX, record(secondX, 'synthetic_two', '2026-11-25T00:00:00Z')],
    ]),
    appliedThroughSequence: '1',
    status: 'ready',
    failureKind: null,
  })
})

describe('useOrgAuditResourceNames entry login', () => {
  it('distinguishes same-name Entries by the login of the exact Entry ID', () => {
    const items = [firstX, secondX, deleted].map((entryId) => ({ entryId, vaultId }))
    const { result } = renderHook(() => useOrgAuditResourceNames(items))

    expect(result.current.resolveEntryLogin(firstX, occurredAt)).toEqual({ login: 'synthetic_one', current: false })
    expect(result.current.resolveEntryLogin(secondX, occurredAt)).toEqual({ login: 'synthetic_two', current: true })
    expect(result.current.resolveEntryLogin(deleted, occurredAt)).toBeUndefined()
    expect(result.current.availableEntryIds.has(deleted)).toBe(false)
  })

  it('resolves the exact Entry when the audit row has no Vault ID', () => {
    const { result } = renderHook(() => useOrgAuditResourceNames([{ entryId: firstX, vaultId: null }]))
    expect(result.current.availableEntryIds.has(firstX)).toBe(true)
    expect(result.current.entryNameById[firstX]).toBe('X')
    expect(result.current.resolveEntryLogin(firstX, occurredAt)).toEqual({ login: 'synthetic_one', current: false })
  })

  it('stops resolving logins after lock clears the member index', () => {
    const { result, rerender } = renderHook(() => useOrgAuditResourceNames([{ entryId: firstX, vaultId }]))
    useMemberSyncStore.getState().clear()
    rerender()
    expect(result.current.resolveEntryLogin(firstX, occurredAt)).toBeUndefined()
    expect(result.current.availableEntryIds.size).toBe(0)
  })
})

describe('useOrgAuditResourceNames icons', () => {
  it('resolves icons only for readable Entries of the listed rows, with their owning Vault', () => {
    const { result } = renderHook(() => useOrgAuditResourceNames([{ entryId: firstX, vaultId: null }, { entryId: deleted, vaultId }]))
    expect(result.current.resolveEntryIcon(firstX)).toEqual({ vaultId, icon: null, type: 1 })
    expect(result.current.resolveEntryIcon(secondX)).toBeUndefined()
    expect(result.current.resolveEntryIcon(deleted)).toBeUndefined()
    expect(result.current.resolveVaultIcon(vaultId)).toEqual({ icon: null, color: null })
  })
})

describe('useOrgAuditResourceNames links', () => {
  it('links only live Entries and Vaults present in member state', () => {
    const softDeleted = { ...record(secondX, 'synthetic_two', occurredAt), state: 'deleted' as const }
    useMemberSyncStore.getState().vaults.get(vaultId)!.entries.set(secondX, softDeleted)
    const gone = '66666666-6666-4666-8666-666666666666'
    const { result } = renderHook(() => useOrgAuditResourceNames([
      { entryId: firstX, vaultId }, { entryId: secondX, vaultId }, { entryId: null, vaultId: gone },
    ]))
    expect(result.current.linkableEntryIds.has(firstX)).toBe(true)
    expect(result.current.availableEntryIds.has(secondX)).toBe(true)
    expect(result.current.linkableEntryIds.has(secondX)).toBe(false)
    expect(result.current.linkableVaultIds.has(vaultId)).toBe(true)
    expect(result.current.linkableVaultIds.has(gone)).toBe(false)
    expect(result.current.resolveVaultName(gone)).not.toBe('')
  })
})
