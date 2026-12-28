import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { GRANT_MUTATION_INVALIDATION_KEYS } from '../../grants/query-keys'
import { refreshRotationsQuickly } from '../../vaults/rotation/rotation-store'
import { AGENTS_QUERY_KEY } from '../use-agents'
import {
  addGuardians,
  getAgentGuardianship,
  getVaultAgentVisibility,
  handOverAgent,
  hideVault,
  previewAddGuardians,
  previewHandOver,
  previewHideVault,
  previewReassign,
  previewRemoveGuardian,
  reassignAgentOwner,
  removeGuardian,
  showVault,
  type RevocationPreview,
} from './guardianship-api'

export const guardianshipQueryKey = (agentId: string) => [...AGENTS_QUERY_KEY, agentId, 'guardianship'] as const
export const vaultAgentVisibilityQueryKey = (vaultId: string) => ['vaults', vaultId, 'agent-visibility'] as const

export function useGuardianship(agentId: string, enabled = true) {
  return useQuery({
    queryKey: guardianshipQueryKey(agentId),
    queryFn: ({ signal }) => getAgentGuardianship(agentId, signal),
    staleTime: 15_000,
    enabled,
  })
}

export function useVaultAgentVisibility(vaultId: string) {
  return useQuery({
    queryKey: vaultAgentVisibilityQueryKey(vaultId),
    queryFn: ({ signal }) => getVaultAgentVisibility(vaultId, signal),
    staleTime: 15_000,
  })
}

/** Previews are computed fresh for each dialog: they must match the state the change will act on. */
export function useRevocationPreview(key: readonly unknown[], fetch: (signal: AbortSignal) => Promise<RevocationPreview>, enabled = true) {
  return useQuery({
    queryKey: ['agents', 'revocation-preview', ...key],
    queryFn: ({ signal }) => fetch(signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    enabled,
  })
}

export const hideVaultPreview = (agentId: string, vaultId: string) => (signal: AbortSignal) => previewHideVault(agentId, vaultId, signal)
export const removeGuardianPreview = (agentId: string, userId: string) => (signal: AbortSignal) => previewRemoveGuardian(agentId, userId, signal)
export const addGuardiansPreview = (agentId: string, userIds: string[], hidden: string[]) => (signal: AbortSignal) =>
  previewAddGuardians(agentId, userIds, hidden, signal)
export const handOverPreview = (agentId: string, newOwnerId: string, hidden: string[]) => (signal: AbortSignal) =>
  previewHandOver(agentId, newOwnerId, hidden, signal)
export const reassignPreview = (agentId: string, newOwnerId: string) => (signal: AbortSignal) => previewReassign(agentId, newOwnerId, signal)

/** Every guardianship change can move Agents between lists, revoke accesses and leave a rotation to do. */
function useGuardianshipMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: AGENTS_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: ['vaults'] })
      for (const queryKey of GRANT_MUTATION_INVALIDATION_KEYS) void queryClient.invalidateQueries({ queryKey })
      refreshRotationsQuickly()
    },
  })
}

export const useShowVaults = (agentId: string) =>
  useGuardianshipMutation((vaultIds: string[]) => Promise.all(vaultIds.map((vaultId) => showVault(agentId, vaultId))))
export const useHideVault = () =>
  useGuardianshipMutation(({ agentId, vaultId }: { agentId: string; vaultId: string }) => hideVault(agentId, vaultId))
export const useShowVault = () =>
  useGuardianshipMutation(({ agentId, vaultId }: { agentId: string; vaultId: string }) => showVault(agentId, vaultId))
export const useAddGuardians = (agentId: string) =>
  useGuardianshipMutation(({ userIds, hiddenVaultIds }: { userIds: string[]; hiddenVaultIds: string[] }) => addGuardians(agentId, userIds, hiddenVaultIds))
export const useRemoveGuardian = (agentId: string) => useGuardianshipMutation((userId: string) => removeGuardian(agentId, userId))
export const useHandOver = (agentId: string) =>
  useGuardianshipMutation(({ newOwnerId, hiddenVaultIds }: { newOwnerId: string; hiddenVaultIds: string[] }) => handOverAgent(agentId, newOwnerId, hiddenVaultIds))
export const useReassignOwner = (agentId: string) => useGuardianshipMutation((newOwnerId: string) => reassignAgentOwner(agentId, newOwnerId))
