import { useState } from 'react'
import { useMemberSyncStore } from '../../vaults/sync/member-sync-store'

export function useWritableVaultIds(): string[] {
  const vaults = useMemberSyncStore((state) => state.vaults)
  return [...vaults.values()].filter((vault) => vault.status === 'ready' && vault.metadata).map((vault) => vault.vaultId)
}

/**
 * The Vault a submission is saved in. Derived, not initialised once: after a deep-link unlock the Vaults
 * arrive later. An explicit choice wins while that Vault stays writable; otherwise the suggestion, then the first Vault.
 */
export function useWritableVaultChoice(suggestedVaultId: string | undefined) {
  const [chosen, setVaultId] = useState<string | null>(null)
  const writable = useWritableVaultIds()
  const vaultId = [chosen, suggestedVaultId].find((id) => id && writable.includes(id)) ?? writable[0] ?? ''
  return { vaultId, setVaultId }
}
