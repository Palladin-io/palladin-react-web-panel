import { useCallback, useMemo } from 'react'
import { shortenKey } from '../../shared/lib/shorten-key'
import { useMemberSyncStore } from '../vaults/sync/member-sync-store'
import { buildMemberEntryList } from '../vaults/sync/member-entry-list'
import { buildMemberVaultList } from '../vaults/sync/member-vault-list'
import type { EntryType } from '../vaults/types'
import type { AuditLogItem } from './api/audit-api'
import type { AuditFilterOption } from './components/audit-filter-bar'

export interface AuditEntryLogin {
  login: string
  /** The Entry changed after this event, so the login is current, not proven historical. */
  current: boolean
}

/** Decrypted Entry presentation for the audit chip icon; never sent to the backend. */
export interface AuditEntryIcon {
  vaultId: string
  icon: string | null
  type: EntryType
}

export interface AuditVaultIcon {
  icon: string | null
  color: string | null
}

export interface OrgAuditResourceNames {
  resolveEntryIcon: (entryId: string) => AuditEntryIcon | undefined
  resolveVaultIcon: (vaultId: string) => AuditVaultIcon | undefined
  entryNameById: Record<string, string>
  /** Entries resolved from the unlocked member index; others render as unavailable. */
  availableEntryIds: ReadonlySet<string>
  resolveEntryLogin: (entryId: string, occurredAt: string) => AuditEntryLogin | undefined
  vaultNameById: Record<string, string>
  vaultOptions: AuditFilterOption[]
  resolveEntryName: (entryId: string) => string
  resolveVaultName: (vaultId: string) => string
}

/** Keep decrypted Vault/Entry labels client-side while org audit filters stay opaque. */
export function useOrgAuditResourceNames(
  items: ReadonlyArray<Pick<AuditLogItem, 'entryId' | 'vaultId'>>,
): OrgAuditResourceNames {
  const memberVaults = useMemberSyncStore((state) => state.vaults)

  const vaultOptions = useMemo(
    () => [...memberVaults.values()].map((vault) => ({
      value: vault.vaultId,
      label: vault.metadata?.name ?? shortenKey(vault.vaultId),
    })),
    [memberVaults],
  )

  const { entryNameById, vaultNameById, entryRecords } = useMemo(() => {
    const entryNames: Record<string, string> = {}
    const vaultNames: Record<string, string> = {}
    const records = new Map<string, { username: string | null; updatedAt: string }>()

    for (const item of items) {
      const vault = item.vaultId ? memberVaults.get(item.vaultId) : undefined
      if (item.vaultId) vaultNames[item.vaultId] = vault?.metadata?.name ?? shortenKey(item.vaultId)
      if (!item.entryId) continue

      // Entry IDs are globally unique; a row without a Vault ID still binds to that exact Entry.
      const record = item.vaultId
        ? vault?.entries.get(item.entryId)
        : [...memberVaults.values()].map((candidate) => candidate.entries.get(item.entryId!)).find(Boolean)
      const readable = record && !record.corrupt && record.payload ? record : null
      entryNames[item.entryId] = readable?.payload?.memberLabel || shortenKey(item.entryId)
      if (readable) records.set(item.entryId, { username: readable.payload?.username ?? null, updatedAt: readable.updatedAt })
    }

    return { entryNameById: entryNames, vaultNameById: vaultNames, entryRecords: records }
  }, [items, memberVaults])

  const availableEntryIds = useMemo(() => new Set(entryRecords.keys()), [entryRecords])

  const vaultIcons = useMemo(
    () => new Map(buildMemberVaultList(memberVaults).map((vault) => [vault.id, { icon: vault.icon, color: vault.color }])),
    [memberVaults],
  )
  const entryIcons = useMemo(() => {
    const icons = new Map<string, AuditEntryIcon>()
    for (const vault of memberVaults.values()) {
      for (const entry of buildMemberEntryList(vault)) {
        if (!entry.corrupt) icons.set(entry.id, { vaultId: vault.vaultId, icon: entry.icon, type: entry.type })
      }
    }
    return icons
  }, [memberVaults])
  const resolveEntryIcon = useCallback((entryId: string) => entryIcons.get(entryId), [entryIcons])
  const resolveVaultIcon = useCallback((vaultId: string) => vaultIcons.get(vaultId), [vaultIcons])
  const resolveEntryLogin = useCallback((entryId: string, occurredAt: string) => {
    const record = entryRecords.get(entryId)
    if (!record?.username) return undefined
    return { login: record.username, current: Date.parse(record.updatedAt) > Date.parse(occurredAt) }
  }, [entryRecords])

  const resolveEntryName = useCallback(
    (entryId: string) => entryNameById[entryId] ?? shortenKey(entryId),
    [entryNameById],
  )
  const resolveVaultName = useCallback(
    (vaultId: string) => vaultNameById[vaultId] ?? shortenKey(vaultId),
    [vaultNameById],
  )

  return {
    entryNameById,
    availableEntryIds,
    resolveEntryIcon,
    resolveVaultIcon,
    resolveEntryLogin,
    vaultNameById,
    vaultOptions,
    resolveEntryName,
    resolveVaultName,
  }
}
