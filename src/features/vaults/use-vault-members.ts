import { useEffect } from 'react'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ORGANIZATION_MEMBERS_QUERY_KEY,
  requestOrganizationMemberRemoval,
  type MemberRemovalRequest,
} from '../../shared/api/organization-members-api'
import {
  getVaultMembers,
} from './api/vault-members-api'
import { pendingRotationsQueryKey } from './use-pending-rotations'
import { subscribeRealtimeHints } from '../../shared/lib/realtime-hints'

export const vaultMembersQueryKey = (vaultId: string) =>
  ['vaults', vaultId, 'members'] as const

export function useVaultMembers(vaultId: string, enabled = true, poll = true) {
  const queryClient = useQueryClient()
  useEffect(() => subscribeRealtimeHints((hint) => {
    if (hint === 'vault-sync' || hint === 'reconnected') {
      void queryClient.invalidateQueries({ queryKey: vaultMembersQueryKey(vaultId) })
    }
  }), [queryClient, vaultId])
  return useInfiniteQuery({
    queryKey: vaultMembersQueryKey(vaultId),
    queryFn: ({ pageParam }) => getVaultMembers(vaultId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextAfterId ?? undefined,
    staleTime: 30_000,
    refetchInterval: poll ? 30_000 : false,
    enabled,
  })
}

export function useRequestMemberRemoval(vaultId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ memberId, agentOwnerReassignments }: MemberRemovalRequest) =>
      requestOrganizationMemberRemoval(memberId, agentOwnerReassignments),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: vaultMembersQueryKey(vaultId) }),
        queryClient.invalidateQueries({ queryKey: ORGANIZATION_MEMBERS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: pendingRotationsQueryKey }),
      ])
    },
  })
}
