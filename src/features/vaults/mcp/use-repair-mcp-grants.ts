import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '../../auth'
import { canRepairMcpGrants, repairMcpGrants } from './mcp-grant-material'
import type { McpEntryHead } from './mcp-material'

/**
 * Finishes a restore by a member who may not manage access: whoever opens the server with both permissions
 * gives Agents that kept their access a package they can use again.
 */
export function useRepairMcpGrants({ vaultId, entryId, currentRevision }: McpEntryHead): void {
  const queryClient = useQueryClient()
  const allowed = useAuthStore((state) => state.privateKey !== null && canRepairMcpGrants(state.permissions))
  useEffect(() => {
    if (!allowed) return
    void repairMcpGrants(vaultId, entryId)
      .then((repaired) => repaired > 0 ? queryClient.invalidateQueries({ queryKey: ['grants'] }) : undefined)
      .catch(() => undefined)
  }, [allowed, vaultId, entryId, currentRevision, queryClient])
}
