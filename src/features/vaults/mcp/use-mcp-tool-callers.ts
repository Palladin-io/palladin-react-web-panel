import { useQuery } from '@tanstack/react-query'
import { mcpAuditToolRef } from '../../../shared/crypto/mcp-server'
import { PERMISSION_AUDIT_VIEW } from '../../../shared/lib/permissions'
import { getVaultAuditLogs } from '../../audit/api/audit-api'
import { useAuthStore } from '../../auth'
import { withMcpServerMaterial } from './mcp-material'
import type { McpServerDetail } from './use-mcp-server'

export const RECENT_MCP_CALLS = 100

/** Agents that called each of `tools` in the latest calls of this server; null when this member cannot read the audit log. */
export function useMcpToolCallers({ head }: McpServerDetail, tools: readonly string[]): Readonly<Record<string, string[]>> | null {
  const canView = useAuthStore((state) => (state.permissions & PERMISSION_AUDIT_VIEW) !== 0)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const { data } = useQuery({
    queryKey: ['mcp', 'tool-callers', head.vaultId, head.entryId, head.currentRevision, session, tools],
    enabled: canView && tools.length > 0, gcTime: 0, retry: false,
    queryFn: async () => {
      const { items } = await getVaultAuditLogs(head.vaultId, { entryId: head.entryId, actions: 'mcp.tool-called,mcp.tool-failed', pageSize: RECENT_MCP_CALLS })
      return withMcpServerMaterial(head, (material) => Object.fromEntries(tools.map((tool) => {
        const toolRef = mcpAuditToolRef(material, tool)
        return [tool, [...new Set(items.flatMap(({ metadata, agentId }) => metadata.toolRef === toolRef && agentId ? [agentId] : []))]]
      })))
    },
  })
  return data ?? null
}
