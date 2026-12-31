import { mcpServerQueryKey } from '../vaults/mcp/use-mcp-server'
import { MCP_SERVER_STATES_QUERY_KEY } from '../vaults/mcp/use-mcp-server-states'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { confirmPendingGrantNotificationProjection } from '../../shared/lib/pending-grant-notification-reconciliation'
import { emitRealtimeHint } from '../../shared/lib/realtime-hints'
import { AGENTS_QUERY_KEY } from '../agents/use-agents'
import { GRANTS_QUERY_KEY } from '../grants'
import { SUBMISSIONS_QUERY_KEY } from '../submissions/use-submissions'
import { entryDetailQueryKey } from '../vaults/use-entries'
import type { NotificationPayload } from './notification-types'
import { NOTIFICATIONS_QUERY_KEY } from './notification-queries'

/**
 * Maps an incoming notification to the TanStack Query keys that should be
 * invalidated so the affected lists/detail panels refetch.
 *
 * Shared by both transports (SignalR push and FCM foreground messages) so the
 * invalidation policy lives in exactly one place.
 */
export function useNotificationInvalidation() {
  const queryClient = useQueryClient()

  return useCallback(
    (payload: NotificationPayload) => {
      const { type, data } = payload
      if (type === 'grant_approved' || type === 'grant_denied') {
        confirmPendingGrantNotificationProjection(
          queryClient,
          data.grantId ?? payload.subjectId,
        )
      }
      queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY })

      switch (type) {
        case 'grant_pending':
        case 'grant_approved':
        case 'grant_denied':
        case 'grant_revoked': {
          // Any grant lifecycle change refreshes every grant view. Invalidating
          // the root key prefix-matches all of them: pending queue/badge
          // (['grants','pending']) and the org-wide grants list (['grants','org']),
          // giving cross-client live updates.
          queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY })
          break
        }

        case 'agent_pending': {
          queryClient.invalidateQueries({ queryKey: AGENTS_QUERY_KEY })
          break
        }

        case 'agent_approved': {
          queryClient.invalidateQueries({ queryKey: AGENTS_QUERY_KEY })
          // Emitted here, not per transport, so whichever of FCM/SignalR wins
          // deduplication still schedules the Agent Discovery repair.
          emitRealtimeHint('agent-approved')
          break
        }

        case 'credential_accessed': {
          // An access event changes the agent's activity and the entry's logs.
          queryClient.invalidateQueries({ queryKey: AGENTS_QUERY_KEY })
          // Entry-level logs live under the entry detail key — only invalidate
          // when we actually know which entry/vault was touched.
          if (data.vaultId && data.entryId) {
            queryClient.invalidateQueries({
              queryKey: entryDetailQueryKey(data.vaultId, data.entryId),
            })
          }
          break
        }

        case 'submission_pending':
        case 'submission_resolved':
        case 'submission_approved':
        case 'submission_denied': {
          queryClient.invalidateQueries({ queryKey: SUBMISSIONS_QUERY_KEY })
          break
        }

        case 'mcp_catalog_pending':
        case 'mcp_reconnect_required':
        case 'mcp_reconnected': {
          queryClient.invalidateQueries({ queryKey: MCP_SERVER_STATES_QUERY_KEY })
          if (data.vaultId && data.entryId) {
            queryClient.invalidateQueries({ queryKey: mcpServerQueryKey({ vaultId: data.vaultId, entryId: data.entryId }) })
          }
          break
        }

        case 'credential_stale': {
          // An agent reported the credential isn't working — refresh the entry
          // detail so any "stale" badge / last-failure surface updates.
          if (data.vaultId && data.entryId) {
            queryClient.invalidateQueries({
              queryKey: entryDetailQueryKey(data.vaultId, data.entryId),
            })
          }
          break
        }

        default:
          // Unknown type — nothing to invalidate. The toast still fires so the
          // user is informed even for a type the client doesn't model yet.
          break
      }
    },
    [queryClient],
  )
}
