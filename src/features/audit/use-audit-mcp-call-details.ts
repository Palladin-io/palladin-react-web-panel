import { useCallback, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { openVaultMcpCallDetails, type McpCallDetails, type McpCallDetailsSource } from '../../shared/crypto/mcp-call-details'
import { memberKeyFor, useAuthStore } from '../auth'
import { collectWantedGrants } from '../grants'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import type { AuditLogItem } from './api/audit-api'

const MCP_CALL_EVENTS = new Set(['mcp.tool-called', 'mcp.tool-failed', 'mcp.tool-denied'])
const MCP_CALL_DETAILS_QUERY_KEY = ['audit-logs', 'mcp-call-details'] as const

export type AuditMcpCallDetails = { status: 'opened'; details: McpCallDetails } | { status: 'unavailable' }

interface McpCallRow {
  item: AuditLogItem & { encryptedDetails: NonNullable<AuditLogItem['encryptedDetails']> }
  vaultId: string
  expected: McpCallDetailsSource['expected']
}

const UNAVAILABLE: AuditMcpCallDetails = { status: 'unavailable' }
const EMPTY: ReadonlyMap<string, AuditMcpCallDetails> = new Map()

/**
 * Opens the Agent-sealed tool name and arguments of MCP call rows on this device. Results stay in
 * the in-memory query cache of the unlocked session; a row with an envelope that does not verify
 * against its own coordinates is `unavailable`, a row without one has no details.
 */
export function useAuditMcpCallDetails(items: readonly AuditLogItem[]): (item: AuditLogItem) => AuditMcpCallDetails | undefined {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const rows = useMemo(() => items.flatMap((item) => {
    const row = mcpCallRow(item)
    return row ? [row] : []
  }), [items])
  const invalidIds = useMemo(() => new Set(items.filter((item) => item.encryptedDetails && !mcpCallRow(item)).map(({ id }) => id)), [items])

  const query = useQuery({
    queryKey: [...MCP_CALL_DETAILS_QUERY_KEY, session, rows.map(({ item }) => item.id)] as const,
    enabled: sessionKey !== null && rows.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const opened = new Map<string, AuditMcpCallDetails>()
      if (!sessionKey) return opened
      const byVault = new Map<string, McpCallRow[]>()
      for (const row of rows) byVault.set(row.vaultId, [...byVault.get(row.vaultId) ?? [], row])
      await Promise.all([...byVault].map(async ([vaultId, vaultRows]) => {
        try {
          const grantIdsByAgent = new Map<string, Set<string>>()
          for (const { expected } of vaultRows) grantIdsByAgent.set(expected.agentId, (grantIdsByAgent.get(expected.agentId) ?? new Set()).add(expected.grantId))
          const [vault, ...grants] = await Promise.all([
            getEncryptedVault(vaultId),
            // Filtering by the row's Agent lets its owner and guardians open details without GrantManage.
            ...[...grantIdsByAgent].map(([agentId, grantIds]) => collectWantedGrants(vaultId, grantIds, agentId).catch(() => [])),
          ])
          const grantsById = new Map(grants.flat().map((grant) => [grant.id, grant]))
          const sources = vaultRows.flatMap(({ item, expected }): McpCallDetailsSource[] => {
            const grant = grantsById.get(expected.grantId)
            // The signing key must belong to the Agent named by the row itself.
            if (!grant?.agentSigningKey || grant.agentId !== expected.agentId) return []
            return [{ id: item.id, envelope: item.encryptedDetails, agentSigningKey: grant.agentSigningKey, expected }]
          })
          const details = await openVaultMcpCallDetails(vaultId, vault, memberKeyFor(sessionKey), sources)
          if (useAuthStore.getState().privateKey !== sessionKey) return
          for (const [id, value] of details) if (value) opened.set(id, { status: 'opened', details: value })
        } catch {
          // A locked or unreadable Vault leaves its rows unavailable without failing the log.
        }
      }))
      return opened
    },
  })

  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: MCP_CALL_DETAILS_QUERY_KEY })
  }, [queryClient, sessionKey])

  const opened = sessionKey ? query.data : undefined
  const settled = query.isSuccess || query.isError
  return useCallback((item: AuditLogItem) => {
    if (!item.encryptedDetails || !sessionKey) return undefined
    if (invalidIds.has(item.id)) return UNAVAILABLE
    if (!settled) return undefined
    return (opened ?? EMPTY).get(item.id) ?? UNAVAILABLE
  }, [invalidIds, opened, sessionKey, settled])
}

function mcpCallRow(item: AuditLogItem): McpCallRow | null {
  const { encryptedDetails, vaultId, entryId, agentId, metadata } = item
  const { grantId, eventId, toolRef } = metadata
  if (!encryptedDetails || !MCP_CALL_EVENTS.has(item.eventType)) return null
  if (!vaultId || !entryId || !agentId || !grantId || !eventId || !toolRef) return null
  return { item: { ...item, encryptedDetails }, vaultId, expected: { entryId, grantId, agentId, eventId, toolRef } }
}
