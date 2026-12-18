import { useCallback, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '../../auth'
import { canManageMcpAccess } from './mcp-grant-material'
import type { McpEntryHead } from './mcp-material'
import { endedMcpAccessKey, hasEndedMcpGrants, rotateMcpServerStateKey, useEndedMcpAccessStore } from './mcp-state-key-rotation'
import { mcpServerQueryKey } from './use-mcp-server'

/**
 * The first member with both permissions who opens a server whose access ended changes its state and policy keys.
 * `failed` stays until a later attempt starts, whatever the error was.
 */
export function useMcpStateKeyRotation(head: McpEntryHead, required: boolean | undefined): { failed: boolean; retry: () => void } {
  const queryClient = useQueryClient()
  const allowed = useAuthStore((state) => state.privateKey !== null && canManageMcpAccess(state.permissions))
  const { vaultId, entryId, currentRevision } = head
  const failed = useEndedMcpAccessStore((state) => state.failed.has(endedMcpAccessKey(vaultId, entryId)))
  const rotate = useCallback(() => {
    void rotateMcpServerStateKey(vaultId, entryId)
      .then(() => queryClient.invalidateQueries({ queryKey: mcpServerQueryKey({ vaultId, entryId }) }))
      .catch(() => undefined)
  }, [queryClient, vaultId, entryId])
  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    void (async () => {
      if (!cancelled && (required || await hasEndedMcpGrants(vaultId, entryId))) rotate()
    })()
    return () => { cancelled = true }
  }, [allowed, required, vaultId, entryId, currentRevision, rotate])
  return { failed, retry: rotate }
}
