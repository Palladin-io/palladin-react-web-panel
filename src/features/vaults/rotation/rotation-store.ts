import { create } from 'zustand'
import type { RotationStep } from './rotation-engine'

export type VaultRotationStep = 'pending' | RotationStep | 'done' | 'failed'
export type AccessRemovalKind = 'deactivated' | 'deleted' | 'member'

interface RotationUiState {
  dialogOpen: boolean
  removal: { kind: AccessRemovalKind; name: string } | null
  /** Vaults the user chose for a manual rotation while no removal rotation is pending. */
  manualVaultIds: string[] | null
  /** Progress of Vaults rotated in this tab; ids and steps only, never key material. */
  steps: Record<string, VaultRotationStep>
  running: boolean
  historyVaultId: string | null
  /** Presentation of the last completed removal rotation in this tab, for the Inbox. */
  completed: { removed: string[]; vaults: string[]; at: string } | null
}

export const useRotationStore = create<RotationUiState>(() => ({
  dialogOpen: false,
  removal: null,
  manualVaultIds: null,
  steps: {},
  running: false,
  historyVaultId: null,
  completed: null,
}))

export const openRotation = () => useRotationStore.setState({ dialogOpen: true, removal: null })
export const closeRotation = () => useRotationStore.setState((state) => ({
  dialogOpen: false,
  ...(state.running ? {} : { manualVaultIds: null, steps: {} }),
}))
export const dismissRemoval = () => useRotationStore.setState({ removal: null })
export const openKeyHistory = (vaultId: string | null) => useRotationStore.setState({ historyVaultId: vaultId })
export const showAccessRemoved = (kind: AccessRemovalKind, name: string) =>
  useRotationStore.setState({ removal: { kind, name }, completed: null })

/** A manual rotation joins a pending removal rotation instead of starting a second one. */
export function openManualRotation(vaultIds: string[], hasPendingRotation: boolean) {
  useRotationStore.setState(hasPendingRotation
    ? { dialogOpen: true, removal: null }
    : { dialogOpen: true, removal: null, manualVaultIds: vaultIds, steps: {} })
}

export function setVaultStep(vaultId: string, step: VaultRotationStep) {
  useRotationStore.setState((state) => ({ steps: { ...state.steps, [vaultId]: step } }))
}
