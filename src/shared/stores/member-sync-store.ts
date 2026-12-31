import { create } from 'zustand'
import { isUngrantableEntryType, normalizeEntryType } from '../types/entry-type'
import { type MemberVaultMetadataV1, type ReadMemberIndexV1, memberIndexSearchValues } from '@palladin/crypto'

interface MemberVaultSummary {
  id: string
  isDefault: boolean
  createdAt: string
  updatedAt: string
  memberCount: number
  entryCount: number
  activeGrantCount: number
  memberSequence: string
}

export type MemberEntryState = 'active' | 'archived' | 'deleted'
export type MemberSyncStatus = 'idle' | 'syncing' | 'resetting' | 'ready' | 'error'
export type MemberVaultFailureKind = 'metadata' | 'sync'

export interface MemberVaultStructure {
  isDefault: boolean
  createdAt: string
  updatedAt: string
  memberCount: number
  entryCount: number
  activeGrantCount: number
}

export interface MemberIndexRecord {
  entryId: string
  state: MemberEntryState
  updatedAt: string
  currentRevision: string
  memberIndexRevision: string
  currentKeyVersion: number
  payload: ReadMemberIndexV1 | null
  corrupt: boolean
}

export interface DecryptedMemberVault {
  vaultId: string
  metadata: MemberVaultMetadataV1 | null
  structure: MemberVaultStructure
  entries: ReadonlyMap<string, MemberIndexRecord>
  appliedThroughSequence: string
  status: Exclude<MemberSyncStatus, 'idle'>
  failureKind: MemberVaultFailureKind | null
}

/**
 * The highest revision of each Entry this page has seen. Kept when the store is cleared: a revision never goes
 * down, so an index with a lower one is an old copy, whatever made the store load it again.
 */
const highestRevisions = new Map<string, bigint>()

function rememberRevisions(vaultId: string, records: Iterable<MemberIndexRecord>): void {
  for (const { entryId, currentRevision } of records) {
    const key = `${vaultId}:${entryId}`
    const revision = BigInt(currentRevision)
    if (revision > (highestRevisions.get(key) ?? 0n)) highestRevisions.set(key, revision)
  }
}

/** The revision of an Entry in the verified local index; null when it is missing, unreadable or an old copy. */
export function currentEntryRevision(vaultId: string, entryId: string): string | null {
  const record = useMemberSyncStore.getState().vaults.get(vaultId)?.entries.get(entryId)
  if (!record || record.corrupt || BigInt(record.currentRevision) < (highestRevisions.get(`${vaultId}:${entryId}`) ?? 0n)) return null
  return record.currentRevision
}

export function isUnsupportedEntry(
  vaults: ReadonlyMap<string, DecryptedMemberVault>, vaultId: string, entryId: string | null | undefined,
): boolean {
  return Boolean(entryId) && vaults.get(vaultId)?.entries.get(entryId!)?.payload?.entryType === 'unsupported'
}

/** An Entry type whose access request can only be denied here; also the suffix of its label key. */
export type UngrantableEntryType = 'unsupported' | 'creditCard' | 'bankAccount'

export function ungrantableEntryType(
  vaults: ReadonlyMap<string, DecryptedMemberVault>, vaultId: string, entryId: string | null | undefined,
): UngrantableEntryType | null {
  const type = entryId ? vaults.get(vaultId)?.entries.get(entryId)?.payload?.entryType : null
  return type === 'unsupported' || (type && isUngrantableEntryType(normalizeEntryType(type))) ? type as UngrantableEntryType : null
}

interface MemberSyncState {
  status: MemberSyncStatus
  vaults: ReadonlyMap<string, DecryptedMemberVault>
  error: string | null
  begin: () => void
  publishVault: (vault: DecryptedMemberVault) => void
  retainVaults: (vaultIds: ReadonlySet<string>) => void
  removeVault: (vaultId: string) => void
  reconcileEntry: (vaultId: string, entry: MemberIndexRecord | { entryId: string; tombstone: true }) => void
  resetVault: (vaultId: string) => void
  failVault: (
    vault: MemberVaultSummary,
    failureKind: MemberVaultFailureKind,
    metadata?: MemberVaultMetadataV1,
  ) => void
  retryGeneration: number
  retry: () => void
  complete: () => void
  fail: () => void
  clear: () => void
}

const initialState = {
  status: 'idle' as const,
  vaults: new Map<string, DecryptedMemberVault>(),
  error: null,
  retryGeneration: 0,
}

export function memberVaultStructure(vault: MemberVaultSummary): MemberVaultStructure {
  return {
    isDefault: vault.isDefault,
    createdAt: vault.createdAt,
    updatedAt: vault.updatedAt,
    memberCount: vault.memberCount,
    entryCount: vault.entryCount,
    activeGrantCount: vault.activeGrantCount,
  }
}

export const useMemberSyncStore = create<MemberSyncState>((set) => ({
  ...initialState,
  begin: () => set({ status: 'syncing', error: null }),
  publishVault: (vault) => {
    rememberRevisions(vault.vaultId, vault.entries.values())
    set((state) => {
      const vaults = new Map(state.vaults)
      vaults.set(vault.vaultId, vault)
      return { vaults }
    })
  },
  retainVaults: (vaultIds) => set((state) => ({
    vaults: new Map(Array.from(state.vaults).filter(([vaultId]) => vaultIds.has(vaultId))),
  })),
  removeVault: (vaultId) => set((state) => ({
    vaults: new Map(Array.from(state.vaults).filter(([currentVaultId]) => currentVaultId !== vaultId)),
  })),
  reconcileEntry: (vaultId, entry) => {
    if (!('tombstone' in entry)) rememberRevisions(vaultId, [entry])
    set((state) => {
      const vault = state.vaults.get(vaultId)
      if (!vault) return state
      const entries = new Map(vault.entries)
      if ('tombstone' in entry) entries.delete(entry.entryId)
      else {
        const current = entries.get(entry.entryId)
        if (!current || BigInt(current.memberIndexRevision) <= BigInt(entry.memberIndexRevision)) entries.set(entry.entryId, entry)
      }
      const vaults = new Map(state.vaults)
      vaults.set(vaultId, { ...vault, entries })
      return { vaults }
    })
  },
  resetVault: (vaultId) => set((state) => {
    const current = state.vaults.get(vaultId)
    if (!current) return state
    const vaults = new Map(state.vaults)
    vaults.set(vaultId, { ...current, status: 'resetting' })
    return { vaults }
  }),
  failVault: (vault, failureKind, metadata) => set((state) => {
    const current = state.vaults.get(vault.id)
    const vaults = new Map(state.vaults)
    vaults.set(vault.id, current && failureKind === 'sync'
      ? {
          ...current,
          metadata: metadata ?? current.metadata,
          structure: memberVaultStructure(vault),
          status: 'error',
          failureKind,
        }
      : {
          vaultId: vault.id,
          metadata: failureKind === 'sync' ? metadata ?? null : null,
          structure: memberVaultStructure(vault),
          entries: new Map(),
          appliedThroughSequence: vault.memberSequence,
          status: 'error',
          failureKind,
        })
    return { vaults }
  }),
  retry: () => set((state) => ({ retryGeneration: state.retryGeneration + 1 })),
  complete: () => set({ status: 'ready', error: null }),
  fail: () => set({ status: 'error', error: 'member-sync-failed' }),
  clear: () => set(initialState),
}))

export function searchMemberIndex(query: string, states?: ReadonlySet<MemberEntryState>): MemberIndexRecord[] {
  const normalized = query.normalize('NFC').trim().toLocaleLowerCase()
  if (!normalized) return []
  const matches: MemberIndexRecord[] = []
  for (const vault of useMemberSyncStore.getState().vaults.values()) {
    for (const entry of vault.entries.values()) {
      if (entry.corrupt || !entry.payload || (states && !states.has(entry.state))) continue
      const fields = memberIndexSearchValues(entry.payload)
      if (fields.some((field) => field.toLocaleLowerCase().includes(normalized))) matches.push(entry)
    }
  }
  return matches
}
