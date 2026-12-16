import { useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { openMcpMemberScope } from '../../shared/crypto/mcp-grant'
import { useAuthStore } from '../auth'
import { withMcpServerMaterial } from '../vaults/mcp/mcp-material'
import { useMemberSyncStore } from '../vaults/sync/member-sync-store'
import { GRANT_TYPE_MCP_ACCESS, type OrgGrant } from './api/org-grants-api'
import type { ShownMcpScope } from './use-mcp-grants'

const MCP_GRANT_SCOPES_QUERY_KEY = ['grants', 'mcp-scopes'] as const
const EMPTY: ReadonlyMap<string, ShownMcpScope> = new Map()

/**
 * Opens the tool scopes of active MCP access grants for their cards, each at the package revision of its
 * own row. A grant of a server this member cannot open is left out.
 */
export function useMcpGrantScopes(grants: readonly OrgGrant[]): ReadonlyMap<string, ShownMcpScope> {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const vaults = useMemberSyncStore((state) => state.vaults)
  const sources = useMemo(() => grants.flatMap((grant) => {
    const record = grant.type === GRANT_TYPE_MCP_ACCESS && grant.memberScope && grant.packageRevision && grant.entryId
      ? vaults.get(grant.vaultId)?.entries.get(grant.entryId) : undefined
    return record && !record.corrupt && record.payload?.entryType === 'mcp' ? [{
      grantId: grant.id, packageRevision: grant.packageRevision!, envelope: grant.memberScope!,
      head: { vaultId: grant.vaultId, entryId: record.entryId, currentRevision: record.currentRevision, currentKeyVersion: record.currentKeyVersion },
    }] : []
  }), [grants, vaults])
  const query = useQuery({
    queryKey: [...MCP_GRANT_SCOPES_QUERY_KEY, session, sources.map(({ grantId, packageRevision, head }) =>
      [grantId, packageRevision, head.currentRevision])],
    enabled: sessionKey !== null && sources.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const scopes = new Map<string, ShownMcpScope>()
      const byServer = new Map<string, typeof sources>()
      for (const source of sources) {
        const key = `${source.head.vaultId}:${source.head.entryId}`
        byServer.set(key, [...byServer.get(key) ?? [], source])
      }
      await Promise.all([...byServer.values()].map((items) => withMcpServerMaterial(items[0].head, (material) => {
        for (const { grantId, packageRevision, envelope } of items) {
          try {
            scopes.set(grantId, { packageRevision, scope: openMcpMemberScope(material, grantId, packageRevision, envelope) })
          } catch { /* this card falls back to the scope kind; the others stay readable */ }
        }
      }).catch(() => undefined)))
      return scopes
    },
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: MCP_GRANT_SCOPES_QUERY_KEY })
  }, [queryClient, sessionKey])
  return sessionKey ? query.data ?? EMPTY : EMPTY
}
