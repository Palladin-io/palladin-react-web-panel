import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import { listPendingRotations, type VaultRotation } from '../../vaults/rotation/rotation-api'
import { pendingRotationsQueryKey } from '../../vaults/use-pending-rotations'

/** How many pending-rotation reasons name the principal, per Vault; `null` when they could not be read. */
export type RotationBaseline = ReadonlyMap<string, number> | null

/**
 * Vaults to rotate: named by the change itself, or the caller's pending CVT-98 rotations in which this principal
 * gained a reason since the baseline taken just before the change. Earlier, unrelated rotations are left out.
 */
export type RotationSource = { vaultIds: string[] } | { principalId: string; baseline: RotationBaseline }

function reasonCounts(rotations: readonly VaultRotation[], principalId: string): Map<string, number> {
  return new Map(rotations.map((rotation) => [
    rotation.vaultId,
    rotation.reasons.filter((reason) => reason.principalId === principalId).length,
  ]))
}

/**
 * The confirmation after a guardianship change, as in the accepted mockup: revoked accesses and the Vaults whose
 * keys should be rotated. Vault names come only from the locally decrypted member store; without them the
 * description is left out.
 */
export function useRevocationFeedback() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const fetchPending = () => queryClient.fetchQuery({
    queryKey: pendingRotationsQueryKey,
    queryFn: ({ signal }) => listPendingRotations(signal),
    staleTime: 0,
    retry: false,
  })

  const baseline = async (principalId: string): Promise<RotationBaseline> =>
    fetchPending().then((rotations) => reasonCounts(rotations, principalId), () => null)

  const report = async (revokedGrantCount: number, source: RotationSource) => {
    let vaultIds: string[] = []
    if ('vaultIds' in source) vaultIds = source.vaultIds
    else if (source.baseline) {
      const before = source.baseline
      const after = reasonCounts(await fetchPending().catch(() => []), source.principalId)
      vaultIds = [...after].filter(([vaultId, count]) => count > (before.get(vaultId) ?? 0)).map(([vaultId]) => vaultId)
    }
    const vaults = useMemberSyncStore.getState().vaults
    const names = [...new Set(vaultIds.flatMap((id) => vaults.get(id)?.metadata?.name ?? []))].join(', ')
    const rotation = t('guardians.rotation.recommended')
    if (revokedGrantCount) toast.success(t('guardians.revokedDone', { count: revokedGrantCount }), names ? { description: `${rotation}: ${names}` } : undefined)
    else if (names) toast.info(rotation, { description: names })
  }

  return { baseline, report }
}
