import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '../../auth'
import { canRepairMcpGrants, repairMcpGrants } from './mcp-grant-material'
import type { McpEntryHead } from './mcp-material'

/**
 * Finishes a restore by a member who may not manage access: whoever opens the server with both permissions
 * gives Agents that kept their access a package they can use again. Returns the Agents it could not help.
 */
export function useRepairMcpGrants({ vaultId, entryId, currentRevision }: McpEntryHead): { failedAgentIds: readonly string[]; retry: () => void } {
  const queryClient = useQueryClient()
  const allowed = useAuthStore((state) => state.privateKey !== null && canRepairMcpGrants(state.permissions))
  const [failedAgentIds, setFailedAgentIds] = useState<readonly string[]>([])
  const latestRun = useRef(0)
  const run = useCallback(() => {
    const id = ++latestRun.current
    void repairMcpGrants(vaultId, entryId).then(({ repaired, failedAgentIds: failed }) => {
      if (latestRun.current === id) setFailedAgentIds([...new Set(failed)])
      if (repaired > 0) void queryClient.invalidateQueries({ queryKey: ['grants'] })
    }).catch(() => undefined)
  }, [queryClient, vaultId, entryId])
  useEffect(() => {
    if (allowed) run()
    return () => { latestRun.current += 1 }
  }, [allowed, run, currentRevision])
  return { failedAgentIds: allowed ? failedAgentIds : [], retry: run }
}
