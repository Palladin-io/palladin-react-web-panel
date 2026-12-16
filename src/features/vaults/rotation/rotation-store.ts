import { create } from 'zustand'
import type { RotationStep } from './rotation-engine'

export type VaultRotationStep = 'pending' | RotationStep | 'done' | 'failed'
export type AccessRemovalKind = 'deactivated' | 'deleted' | 'member'

/** The same removal in Vaults this user cannot rotate; the backend never says which Vaults. */
export interface OtherRotationsSummary {
  /** Vaults another Member can rotate, and those Members' names. */
  waitingCount: number
  rotators: string[]
  /** No remaining Member with access may manage Vaults. */
  permissionMissing: boolean
  /** Vaults without any remaining Member. */
  orphanedCount: number
}

interface RotationUiState {
  dialogOpen: boolean
  removal: { kind: AccessRemovalKind; name: string } | null
  /** Vaults the user chose for a manual rotation while no removal rotation is pending. */
  manualVaultIds: string[] | null
  /** Progress of Vaults rotated in this tab; ids and steps only, never key material. */
  steps: Record<string, VaultRotationStep>
  running: boolean
  historyVaultId: string | null
  /** Who and what this run is about; committed rotations leave the pending list while the dialog is open. */
  run: { removed: string[]; others: OtherRotationsSummary | null } | null
}

export const useRotationStore = create<RotationUiState>(() => ({
  dialogOpen: false,
  removal: null,
  manualVaultIds: null,
  steps: {},
  running: false,
  historyVaultId: null,
  run: null,
}))

export const openRotation = () => useRotationStore.setState({ dialogOpen: true, removal: null })
export const closeRotation = () => useRotationStore.setState((state) => ({
  dialogOpen: false,
  ...(state.running ? {} : { manualVaultIds: null, steps: {}, run: null }),
}))
export const dismissRemoval = () => useRotationStore.setState({ removal: null })
export const openKeyHistory = (vaultId: string | null) => useRotationStore.setState({ historyVaultId: vaultId })
export const showAccessRemoved = (kind: AccessRemovalKind, name: string) =>
  useRotationStore.setState({ removal: { kind, name } })

/** A manual rotation joins a pending removal rotation instead of starting a second one. */
export function openManualRotation(vaultIds: string[], hasPendingRotation: boolean) {
  useRotationStore.setState(hasPendingRotation
    ? { dialogOpen: true, removal: null }
    : { dialogOpen: true, removal: null, manualVaultIds: vaultIds, steps: {} })
}

export function setVaultStep(vaultId: string, step: VaultRotationStep) {
  useRotationStore.setState((state) => ({ steps: { ...state.steps, [vaultId]: step } }))
}
