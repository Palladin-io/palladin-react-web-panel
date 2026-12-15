import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useOrganizationMemberDirectory } from '../../../shared/hooks/use-organization-member-directory'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { emitRealtimeHint } from '../../../shared/lib/realtime-hints'
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { memberKeyFor, unlockSessionSignal, useAuthStore } from '../../auth'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../components/vault-presentation'
import { authenticatedOrganizationId } from '../sync/member-sync-api'
import { pendingRotationsQueryKey, usePendingRotations } from '../use-pending-rotations'
import { VAULTS_QUERY_KEY } from '../use-vaults'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { presentationIconReference } from '@palladin/crypto'
import { listRotationHistory, startRotation, type VaultRotation } from './rotation-api'
import { rotateVault } from './rotation-engine'
import {
  setVaultStep, showAccessRemoved, useRotationStore, type AccessRemovalKind, type VaultRotationStep,
} from './rotation-store'

export interface RotationVaultRow {
  id: string
  name: string
  icon: string
  color: string
  step: VaultRotationStep
}

export const keyHistoryQueryKey = (vaultId: string) => ['vaults', vaultId, 'key-rotations'] as const

export function useKeyHistory(vaultId: string, enabled = true) {
  return useQuery({
    queryKey: keyHistoryQueryKey(vaultId),
    queryFn: ({ signal }) => listRotationHistory(vaultId, signal),
    staleTime: 30_000,
    enabled,
  })
}

export function useRotationDate() {
  const { i18n } = useTranslation()
  return (value: string, time = false) => new Date(value).toLocaleString(i18n.language,
    time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' })
}

export function useCanRotateKeys(): boolean {
  return useAuthStore((state) => (state.permissions & PERMISSION_VAULT_MANAGE) !== 0)
}

/** Names of the principals whose removal requires the pending rotations, resolved without per-row requests. */
export function useRemovedPrincipalNames(rotations: readonly VaultRotation[]): string[] {
  const accessToken = useAuthStore((state) => state.accessToken)
  const memberIds = useMemo(() => rotations.flatMap((rotation) => rotation.reasons
    .filter((reason) => reason.principalType !== 'Agent').map((reason) => reason.principalId)), [rotations])
  const directory = useOrganizationMemberDirectory(organizationIdFromAccessToken(accessToken), memberIds)
  return useMemo(() => {
    const names = new Map<string, string>()
    for (const reason of rotations.flatMap((rotation) => rotation.reasons)) {
      const name = reason.principalName?.trim() || directory.nameById[reason.principalId]
      if (name) names.set(`${reason.principalType}:${reason.principalId}`, name)
    }
    return [...names.values()]
  }, [directory.nameById, rotations])
}

export function useKeyRotationOverview() {
  const canRotate = useCanRotateKeys()
  const pending = usePendingRotations(canRotate)
  const memberVaults = useMemberSyncStore((state) => state.vaults)
  const manualVaultIds = useRotationStore((state) => state.manualVaultIds)
  const steps = useRotationStore((state) => state.steps)
  const running = useRotationStore((state) => state.running)
  const rotations = useMemo(() => pending.data ?? [], [pending.data])
  const pendingByVault = useMemo(() => new Map(rotations.map((rotation) => [rotation.vaultId, rotation])), [rotations])

  const rows = useMemo<RotationVaultRow[]>(() => {
    const ids = manualVaultIds ?? [...new Set([...rotations.map((rotation) => rotation.vaultId), ...Object.keys(steps)])]
    return ids.flatMap((id) => {
      const metadata = memberVaults.get(id)?.metadata
      if (!metadata) return []
      const step = steps[id] ?? (manualVaultIds || pendingByVault.has(id) ? 'pending' : 'done')
      return [{
        id, name: metadata.name, step,
        icon: presentationIconReference(metadata.icon) ?? DEFAULT_VAULT_ICON, color: metadata.color ?? DEFAULT_VAULT_COLOR,
      }]
    })
  }, [manualVaultIds, memberVaults, pendingByVault, rotations, steps])

  return {
    canRotate,
    rotations,
    pendingByVault,
    rows,
    ready: rows.filter((row) => row.step === 'pending' || row.step === 'failed'),
    running,
    manual: manualVaultIds !== null,
    memberVaultIds: [...memberVaults.keys()],
  }
}

/**
 * Rotates the given Vaults one after another, only on the user's explicit
 * action. A manual rotation first starts (or joins) the Vault's requirement.
 * The first failure stops the run; that Vault keeps its current keys.
 */
export function useRotateVaults() {
  const queryClient = useQueryClient()
  return useCallback(async (
    rows: readonly RotationVaultRow[],
    pendingByVault: ReadonlyMap<string, VaultRotation>,
    removed: readonly string[],
  ) => {
    const { privateKey, userId } = useAuthStore.getState()
    if (!privateKey || !userId || useRotationStore.getState().running) return
    const owner = unlockSessionSignal(privateKey)
    useRotationStore.setState({ running: true })
    try {
      const organizationId = authenticatedOrganizationId()
      let completed = true
      for (const { id: vaultId } of rows) {
        setVaultStep(vaultId, 'prepare')
        try {
          const rotationId = pendingByVault.get(vaultId)?.id ?? (await startRotation(vaultId, owner.signal)).id
          await rotateVault({
            organizationId, memberId: userId, memberKey: memberKeyFor(privateKey), vaultId, rotationId,
            signal: owner.signal, onStep: (step) => setVaultStep(vaultId, step),
          })
          setVaultStep(vaultId, 'done')
          await queryClient.invalidateQueries({ queryKey: keyHistoryQueryKey(vaultId) })
        } catch {
          setVaultStep(vaultId, 'failed')
          completed = false
          break
        }
      }
      if (completed && removed.length > 0) {
        useRotationStore.setState({
          completed: { removed: [...removed], vaults: rows.map((row) => row.name), at: new Date().toISOString() },
        })
      }
    } finally {
      owner.release()
      useRotationStore.setState({ running: false })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pendingRotationsQueryKey }),
        queryClient.invalidateQueries({ queryKey: VAULTS_QUERY_KEY }),
      ])
      // A committed rotation raises the Member retention floor; a sync pass then takes a fresh snapshot.
      emitRealtimeHint('vault-sync')
    }
  }, [queryClient])
}

/**
 * After an Agent or Member loses access, offers the rotation that removal
 * requires. Deleting an already deactivated Agent adds no exposure once its
 * rotation finished, so it prompts only while a rotation is still pending.
 */
export function useAccessRemovedPrompt() {
  const queryClient = useQueryClient()
  const canRotate = useCanRotateKeys()
  return useCallback((kind: AccessRemovalKind, name: string) => {
    if (!canRotate) return
    const pending = queryClient.getQueryData<VaultRotation[]>(pendingRotationsQueryKey) ?? []
    void queryClient.invalidateQueries({ queryKey: pendingRotationsQueryKey })
    if (kind === 'deleted' && pending.length === 0) return
    showAccessRemoved(kind, name)
  }, [canRotate, queryClient])
}

export interface RotationNotification {
  id: string
  type: 'key_rotation_required' | 'key_rotation_completed'
  category: string
  titleKey: string
  metadata: Record<string, string>
  occurredAt: string
  readAt: string
  actionState: string
}

/**
 * Inbox cards derived from the authoritative pending-rotation list; there is
 * no backend notification for rotation. Read-marked so the card never reports
 * a synthetic id as seen.
 */
export function useRotationNotifications(): RotationNotification[] {
  const overview = useKeyRotationOverview()
  const removed = useRemovedPrincipalNames(overview.rotations)
  const completed = useRotationStore((state) => state.completed)
  return useMemo(() => {
    if (!overview.canRotate) return []
    if (overview.rotations.length > 0) {
      const occurredAt = overview.rotations.map((rotation) => rotation.triggeredAt).sort()[0]
      return [{
        id: 'key-rotation-required', type: 'key_rotation_required', category: 'actionRequired', titleKey: 'key_rotation',
        metadata: {
          ...(removed.length ? { removed: removed.join(', ') } : {}),
          vaults: overview.rows.filter((row) => row.step !== 'done').map((row) => row.name).join(', '),
          ready: String(overview.ready.length),
        },
        occurredAt, readAt: occurredAt, actionState: 'pending',
      }]
    }
    return completed ? [{
      id: 'key-rotation-completed', type: 'key_rotation_completed', category: 'update', titleKey: 'key_rotation',
      metadata: { removed: completed.removed.join(', '), vaults: completed.vaults.join(', ') },
      occurredAt: completed.at, readAt: completed.at, actionState: 'resolved',
    }] : []
  }, [completed, overview.canRotate, overview.ready.length, overview.rotations, overview.rows, removed])
}
