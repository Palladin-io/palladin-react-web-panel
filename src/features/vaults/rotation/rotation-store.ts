import { create } from 'zustand'
import type { RotationStep } from './rotation-engine'
import type { RotationCheck } from './rotation-unchecked-error'

/** `unchecked`: the keys switched, but reading them back failed. */
export type VaultRotationStep = 'pending' | RotationStep | 'done' | 'unchecked' | 'failed'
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
  /** Vaults the user chose to rotate by hand. */
  manualVaultIds: string[] | null
  /** The chosen Vaults are rotated together with the pending removal rotations. */
  joinsPending: boolean
  /** Progress of Vaults rotated in this tab; ids and steps only, never key material. */
  steps: Record<string, VaultRotationStep>
  /** The rotation each step belongs to; a later rotation of the same Vault starts over. */
  stepRotationIds: Record<string, string>
  /** Outstanding checks of `unchecked` Vaults. */
  checks: Record<string, RotationCheck>
  running: boolean
  historyVaultId: string | null
  /** Until then the rotation lists refresh quickly, because a removal's rotations appear one Vault at a time. */
  refreshQuicklyUntil: number
  /** Whom this run is about; committed rotations leave the pending list while the dialog is open. */
  runRemoved: string[] | null
}

export const useRotationStore = create<RotationUiState>(() => ({
  dialogOpen: false,
  removal: null,
  manualVaultIds: null,
  joinsPending: false,
  steps: {},
  stepRotationIds: {},
  checks: {},
  running: false,
  historyVaultId: null,
  refreshQuicklyUntil: 0,
  runRemoved: null,
}))

export const openRotation = () => useRotationStore.setState({ dialogOpen: true, removal: null })
const NO_PROGRESS = { manualVaultIds: null, joinsPending: false, steps: {}, stepRotationIds: {}, checks: {}, runRemoved: null }
export const closeRotation = () => useRotationStore.setState((state) => ({
  dialogOpen: false,
  ...(state.running ? {} : NO_PROGRESS),
}))
/** Progress of a run that succeeded behind a closed dialog has no reader left. */
export const finishRun = () => useRotationStore.setState((state) => ({
  running: false,
  ...(state.dialogOpen || Object.values(state.steps).some((step) => step === 'failed' || step === 'unchecked') ? {} : NO_PROGRESS),
}))
export const dismissRemoval = () => useRotationStore.setState({ removal: null })
export const openKeyHistory = (vaultId: string | null) => useRotationStore.setState({ historyVaultId: vaultId })
export const showAccessRemoved = (kind: AccessRemovalKind, name: string) =>
  useRotationStore.setState({ removal: { kind, name } })
export const refreshRotationsQuickly = () => useRotationStore.setState({ refreshQuicklyUntil: Date.now() + 20_000 })

/** Opens the chosen Vaults, optionally next to the pending removal rotations; a run in progress is only shown. */
export function openManualRotation(vaultIds: string[], joinsPending: boolean) {
  useRotationStore.setState((state) => ({
    dialogOpen: true, removal: null, ...(state.running ? {} : { ...NO_PROGRESS, manualVaultIds: vaultIds, joinsPending }),
  }))
}

export function setVaultStep(vaultId: string, step: VaultRotationStep) {
  useRotationStore.setState((state) => ({ steps: { ...state.steps, [vaultId]: step } }))
}

export function setVaultUnchecked(vaultId: string, check: RotationCheck) {
  useRotationStore.setState((state) => ({ steps: { ...state.steps, [vaultId]: 'unchecked' }, checks: { ...state.checks, [vaultId]: check } }))
}

export function bindVaultStep(vaultId: string, rotationId: string) {
  useRotationStore.setState((state) => ({ stepRotationIds: { ...state.stepRotationIds, [vaultId]: rotationId } }))
}

/** This tab committed exactly this rotation; the pending list may still show it until the next refetch. */
export function isRotatedHere(
  { steps, stepRotationIds }: Pick<RotationUiState, 'steps' | 'stepRotationIds'>,
  rotation: { id: string; vaultId: string },
): boolean {
  return (steps[rotation.vaultId] === 'done' || steps[rotation.vaultId] === 'unchecked') && stepRotationIds[rotation.vaultId] === rotation.id
}
