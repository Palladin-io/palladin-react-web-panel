import { useCallback, useEffect } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { mcpAuditToolRef, openMcpServerObjects } from '../../../shared/crypto/mcp-server'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { useAuthStore } from '../../auth'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { getMcpServer } from './mcp-api'
import { withMcpServerMaterial, type McpEntryHead } from './mcp-material'

const MCP_TOOL_NAMES_QUERY_KEY = ['mcp', 'tool-names'] as const

async function loadToolNames(head: McpEntryHead, signal: AbortSignal): Promise<Record<string, string>> {
  const response = await getMcpServer(head.vaultId, head.entryId, signal)
  return withMcpServerMaterial(head, (material) => {
    const { catalog } = openMcpServerObjects(material, response)
    const names = [...catalog?.tools ?? [], ...catalog?.removedTools ?? []].map(({ name }) => name)
    return Object.fromEntries(names.map((name) => [mcpAuditToolRef(material, name), name]))
  })
}

/**
 * Names the MCP tools of audit rows from each server's own catalog, on this device. Loads only the servers
 * in `rows` that this member can open; any other reference stays a shortened code.
 */
export function useMcpToolNames(rows: readonly { vaultId?: string | null; entryId?: string | null }[]): (toolRef: string) => string {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const vaults = useMemberSyncStore((state) => state.vaults)
  const heads = new Map<string, McpEntryHead>()
  for (const { vaultId, entryId } of rows) {
    const record = vaultId && entryId ? vaults.get(vaultId)?.entries.get(entryId) : undefined
    if (!vaultId || !record || record.corrupt || record.state !== 'active' || record.payload?.entryType !== 'mcp') continue
    heads.set(record.entryId, { vaultId, entryId: record.entryId, currentRevision: record.currentRevision, currentKeyVersion: record.currentKeyVersion })
  }
  const names = useQueries({
    queries: [...heads.values()].map((head) => ({
      queryKey: [...MCP_TOOL_NAMES_QUERY_KEY, head.vaultId, head.entryId, head.currentRevision, head.currentKeyVersion, session],
      queryFn: ({ signal }: { signal: AbortSignal }) => loadToolNames(head, signal),
      enabled: sessionKey !== null, staleTime: 30_000, gcTime: 0, retry: false,
    })),
    combine: (results) => Object.assign({}, ...results.map(({ data }) => data)) as Record<string, string>,
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: MCP_TOOL_NAMES_QUERY_KEY })
  }, [queryClient, sessionKey])
  // References are keyed per server, so the names of all servers fit in one map.
  return useCallback((toolRef: string) => (sessionKey ? names[toolRef] : undefined) ?? shortenKey(toolRef), [names, sessionKey])
}
