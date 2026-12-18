import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '../../auth'
import { canManageMcpAccess } from './mcp-grant-material'
import type { McpEntryHead } from './mcp-material'
import { hasEndedGrants, rotateMcpServerStateKey } from './mcp-state-key-rotation'
import { mcpServerQueryKey } from './use-mcp-server'

/** The first member with both permissions who opens a server whose access ended changes its state and policy keys. */
export function useMcpStateKeyRotation(head: McpEntryHead, required: boolean | undefined): void {
  const queryClient = useQueryClient()
  const allowed = useAuthStore((state) => state.privateKey !== null && canManageMcpAccess(state.permissions))
  const { vaultId, entryId, currentRevision } = head
  useEffect(() => {
    if (!allowed || !(required || hasEndedGrants(vaultId, entryId))) return
    void rotateMcpServerStateKey(vaultId, entryId)
      .then(() => queryClient.invalidateQueries({ queryKey: mcpServerQueryKey({ vaultId, entryId }) }))
      .catch(() => undefined)
  }, [allowed, required, vaultId, entryId, currentRevision, queryClient])
}
