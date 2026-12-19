import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useMemberSyncStore } from '../../../shared/stores/member-sync-store'
import { listPendingRotations } from '../../vaults/rotation/rotation-api'
import { pendingRotationsQueryKey } from '../../vaults/use-pending-rotations'

/** Vaults to rotate: named by the change itself, or the caller's pending CVT-98 rotations caused by this principal. */
export type RotationSource = { vaultIds: string[] } | { principalId: string }

/**
 * The confirmation after a guardianship change, as in the accepted mockup: revoked accesses and the Vaults whose
 * keys should be rotated. Vault names come only from the locally decrypted member store; without them the
 * description is left out.
 */
export function useRevocationFeedback() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return async (revokedGrantCount: number, source: RotationSource) => {
    const vaultIds = 'vaultIds' in source
      ? source.vaultIds
      : (await queryClient.fetchQuery({
          queryKey: pendingRotationsQueryKey,
          queryFn: ({ signal }) => listPendingRotations(signal),
          staleTime: 0,
          retry: false,
        }).catch(() => []))
          .filter((rotation) => rotation.reasons.some((reason) => reason.principalId === source.principalId))
          .map((rotation) => rotation.vaultId)
    const vaults = useMemberSyncStore.getState().vaults
    const names = [...new Set(vaultIds.flatMap((id) => vaults.get(id)?.metadata?.name ?? []))].join(', ')
    const rotation = t('guardians.rotation.recommended')
    if (revokedGrantCount) toast.success(t('guardians.revokedDone', { count: revokedGrantCount }), names ? { description: `${rotation}: ${names}` } : undefined)
    else if (names) toast.info(rotation, { description: names })
  }
}
