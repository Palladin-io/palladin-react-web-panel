import { useQuery } from '@tanstack/react-query'
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { useAuthStore } from '../../auth'
import { getMcpDependents } from './mcp-api'
import type { McpEntryHead } from './mcp-material'

/** Agents whose access package no longer matches the server, for example after a restore; nothing seals it again for now. */
export function useMcpAccessRenewal({ vaultId, entryId, currentRevision }: McpEntryHead) {
  const canRead = useAuthStore((state) => (state.permissions & PERMISSION_VAULT_MANAGE) !== 0)
  const query = useQuery({
    queryKey: ['mcp', 'renewal', vaultId, entryId, currentRevision], enabled: canRead, retry: false,
    queryFn: async () => [...new Set((await getMcpDependents(vaultId, entryId)).grants.filter((grant) => grant.needsRefresh).map((grant) => grant.agentId))],
  })
  return { failedAgentIds: query.data ?? [], retry: () => void query.refetch() }
}
