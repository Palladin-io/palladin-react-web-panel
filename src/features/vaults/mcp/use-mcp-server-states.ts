import { useQuery } from '@tanstack/react-query'
import { useAuthStore } from '../../auth'
import { listMcpServerStates, type McpServerState } from './mcp-api'

export const MCP_SERVER_STATES_QUERY_KEY = ['mcp', 'states'] as const

/** Connection and change state of one server in a list. Every row shares one request. */
export function useMcpServerState(entryId: string): McpServerState | undefined {
  const unlocked = useAuthStore((state) => state.privateKey !== null)
  return useQuery({
    queryKey: MCP_SERVER_STATES_QUERY_KEY, queryFn: ({ signal }) => listMcpServerStates(signal), enabled: unlocked, staleTime: 30_000,
    select: (states) => states.find((state) => state.entryId === entryId),
  }).data
}
