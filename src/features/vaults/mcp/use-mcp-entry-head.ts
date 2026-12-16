import { useMemo } from 'react'
import { useMemberSyncStore, type DecryptedMemberVault } from '../sync/member-sync-store'
import type { McpEntryHead } from './mcp-material'

/** The current head of an MCP server from the unlocked member index; null when this member cannot open it. */
export function mcpEntryHead(vaults: ReadonlyMap<string, DecryptedMemberVault>, vaultId?: string | null, entryId?: string | null): McpEntryHead | null {
  const record = vaultId && entryId ? vaults.get(vaultId)?.entries.get(entryId) : undefined
  return vaultId && record && !record.corrupt && record.payload?.entryType === 'mcp'
    ? { vaultId, entryId: record.entryId, currentRevision: record.currentRevision, currentKeyVersion: record.currentKeyVersion } : null
}

export function useMcpEntryHead(vaultId: string, entryId: string): McpEntryHead | null {
  const vaults = useMemberSyncStore((state) => state.vaults)
  return useMemo(() => mcpEntryHead(vaults, vaultId, entryId), [vaults, vaultId, entryId])
}
