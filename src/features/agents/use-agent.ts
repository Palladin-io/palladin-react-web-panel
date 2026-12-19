import { useQuery } from '@tanstack/react-query'
import { findAgent } from './api/agents-api'

export function agentQueryKey(agentId: string) {
  return ['agents', agentId] as const
}

export function useAgent(agentId: string) {
  return useQuery({
    queryKey: agentQueryKey(agentId),
    queryFn: () => findAgent(agentId),
    staleTime: 30_000,
    enabled: agentId.length > 0,
  })
}
