import { useMutation, useQueryClient } from '@tanstack/react-query'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { sealMcpCatalogApproval } from '../../../shared/crypto/mcp-server'
import { NOTIFICATIONS_CACHE_ROOT_KEY } from '../../../shared/lib/pending-grant-notification-reconciliation'
import { approveMcpCatalogChange, rejectMcpCatalogChange } from './mcp-api'
import { withMcpServerMaterial } from './mcp-material'
import { mcpServerQueryKey, type McpServerDetail } from './use-mcp-server'
import { MCP_SERVER_STATES_QUERY_KEY } from './use-mcp-server-states'

/** The change on the screen is no longer the one that waits; the newer state has to be shown before a decision. */
export class McpCatalogChangeOutdatedError extends Error {
  constructor() {
    super('The MCP catalog change was replaced or decided')
    this.name = 'McpCatalogChangeOutdatedError'
  }
}

const OUTDATED_KEYS = ['mcp-catalog-change-decided', 'mcp-catalog-stale', 'mcp-policy-stale']

async function approve({ head, shown }: McpServerDetail): Promise<void> {
  const { catalog, proposal } = shown
  if (!catalog || !proposal || proposal.baseCatalogRevision !== shown.catalogRevision) throw new McpCatalogChangeOutdatedError()
  await withMcpServerMaterial(head, (material) => approveMcpCatalogChange(head.vaultId, head.entryId, proposal.changeId, {
    expectedCatalogRevision: shown.catalogRevision, expectedPolicyRevision: shown.policyRevision,
    ...sealMcpCatalogApproval(material, { catalog, policy: shown.policy, policyRevision: shown.policyRevision }, proposal),
  }))
}

export function useMcpCatalogDecision(server: McpServerDetail) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (decision: 'approve' | 'reject') => {
      try {
        if (decision === 'approve') await approve(server)
        else if (server.catalogChange) await rejectMcpCatalogChange(server.head.vaultId, server.head.entryId, server.catalogChange.changeId)
      } catch (error) {
        for (const key of OUTDATED_KEYS) if (await hasApiErrorKey(error, key)) throw new McpCatalogChangeOutdatedError()
        throw error
      }
    },
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: mcpServerQueryKey(server.head) }),
      queryClient.invalidateQueries({ queryKey: MCP_SERVER_STATES_QUERY_KEY }),
      queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_CACHE_ROOT_KEY }),
    ]),
  })
}
