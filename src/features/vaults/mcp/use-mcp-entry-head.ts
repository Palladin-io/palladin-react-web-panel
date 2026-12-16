import { useMemo } from 'react'
import { useMemberSyncStore } from '../sync/member-sync-store'
import type { McpEntryHead } from './mcp-material'

/** The current head of an MCP server from the unlocked member index; null when this member cannot open it. */
export function useMcpEntryHead(vaultId: string, entryId: string): McpEntryHead | null {
  const record = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId))
  return useMemo(() => record && !record.corrupt && record.payload?.entryType === 'mcp'
    ? { vaultId, entryId, currentRevision: record.currentRevision, currentKeyVersion: record.currentKeyVersion }
    : null, [record, vaultId, entryId])
}
