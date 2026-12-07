import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { subscribeRealtimeHints } from '../../shared/lib/realtime-hints'
import { listPendingRotations } from './rotation/rotation-api'

export const pendingRotationsQueryKey = ['vault-key-rotations', 'pending'] as const

export function usePendingRotations(enabled = true) {
  const queryClient = useQueryClient()
  useEffect(() => subscribeRealtimeHints((hint) => {
    if (hint === 'vault-sync' || hint === 'reconnected') {
      void queryClient.invalidateQueries({ queryKey: pendingRotationsQueryKey })
    }
  }), [queryClient])
  return useQuery({
    queryKey: pendingRotationsQueryKey,
    queryFn: ({ signal }) => listPendingRotations(signal),
    staleTime: 30_000,
    refetchInterval: 30_000,
    enabled,
  })
}
