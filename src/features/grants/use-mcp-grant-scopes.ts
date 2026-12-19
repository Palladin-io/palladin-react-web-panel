import { useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { openMcpMemberScope, scopeOfCopy } from '../../shared/crypto/mcp-grant'
import { withMemberVaultKey } from '../vaults/mcp/mcp-grant-material'
import { useAuthStore } from '../auth'
import { mcpEntryHead } from '../vaults/mcp/use-mcp-entry-head'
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
    const { type, memberScope, packageRevision } = grant
    const head = type === GRANT_TYPE_MCP_ACCESS && memberScope && packageRevision ? mcpEntryHead(vaults, grant.vaultId, grant.entryId) : null
    return head && memberScope && packageRevision ? [{ grantId: grant.id, packageRevision, envelope: memberScope, head }] : []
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
      await Promise.all([...byServer.values()].map(async (items) => {
        const { head } = items[0]
        await withMemberVaultKey(head.vaultId, (vaultKey, vaultKeyVersion) => withMcpServerMaterial(head, ({ scope, stateKeyVersion }) => {
          for (const { grantId, packageRevision, envelope } of items) {
            try {
              const copy = openMcpMemberScope(vaultKey, { ...scope, grantId, packageRevision, vaultKeyVersion, stateKeyVersion }, envelope)
              scopes.set(grantId, { packageRevision, scope: scopeOfCopy(copy), copy: envelope })
            } catch { /* this card falls back to the scope kind; the others stay readable */ }
          }
        })).catch(() => undefined)
      }))
      return scopes
    },
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: MCP_GRANT_SCOPES_QUERY_KEY })
  }, [queryClient, sessionKey])
  return sessionKey ? query.data ?? EMPTY : EMPTY
}
