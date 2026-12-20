import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '../auth/stores/auth-store'
import { canAdministerAgents, canUseAgents } from '../../shared/lib/permissions'
import { getAgents, type AgentListScope } from './api/agents-api'

/** Key of the caller's own and guarded Agents; every Agents query shares this prefix. */
export const AGENTS_QUERY_KEY = ['agents'] as const
const ALL_AGENTS_QUERY_KEY = ['agents', 'all'] as const

export function useAgents(scope: AgentListScope = 'mine', enabled = true) {
  const permissions = useAuthStore((s) => s.permissions)
  const all = scope === 'all'

  return useQuery({
    queryKey: all ? ALL_AGENTS_QUERY_KEY : AGENTS_QUERY_KEY,
    queryFn: () => getAgents(scope),
    staleTime: 30_000,
    enabled: enabled && (all ? canAdministerAgents(permissions) : canUseAgents(permissions)),
  })
}

export function useAgentPermissions() {
  const permissions = useAuthStore((s) => s.permissions)
  return {
    canManage: canAdministerAgents(permissions),
    canUseAgents: canUseAgents(permissions),
  }
}

/**
 * Agent list for read-only name resolution (e.g. the audit log), NOT gated on
 * an Agents permission — a viewer with another permission (e.g. AuditView) must still be
 * able to map agent ids to names. The caller passes `enabled` (its own view
 * gate). Shares the `useAgents` cache of the matching scope, so it adds no
 * extra request. This is a stopgap until the backend denormalises
 * `agentName` onto audit rows.
 */
export function useAgentNames(enabled = true) {
  const permissions = useAuthStore((s) => s.permissions)
  // Administrators resolve every Agent in the organization; others only their own and guarded ones.
  const all = canAdministerAgents(permissions)
  const queryKey = all ? ALL_AGENTS_QUERY_KEY : AGENTS_QUERY_KEY
  const query = useQuery({
    queryKey,
    queryFn: () => getAgents(all ? 'all' : 'mine'),
    staleTime: 30_000,
    enabled,
  })
  return { ...query, queryKey }
}
