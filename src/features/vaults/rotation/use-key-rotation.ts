import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getOrganizationMembers, ORGANIZATION_MEMBERS_QUERY_KEY } from '../../../shared/api/organization-members-api'
import { useOrganizationMemberDirectory } from '../../../shared/hooks/use-organization-member-directory'
import { organizationIdFromAccessToken } from '../../../shared/lib/organization-scope'
import { emitRealtimeHint } from '../../../shared/lib/realtime-hints'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { memberKeyFor, unlockSessionSignal, useAuthStore } from '../../auth'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../components/vault-presentation'
import { authenticatedOrganizationId } from '../sync/member-sync-api'
import { otherVaultsQueryKey, pendingRotationsQueryKey, rotationsQueryKey, usePendingRotations } from '../use-pending-rotations'
import { VAULTS_QUERY_KEY } from '../use-vaults'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { presentationIconReference } from '@palladin/crypto'
import {
  listOtherVaultRotations, listPendingRotations, listRecentRotations, listRotationHistory, startRotation, type VaultRotation,
} from './rotation-api'
import { rotateVault, RotationUncheckedError } from './rotation-engine'
import { isRotationForbidden, rotationListPolicy } from './rotation-query-policy'
import {
  bindVaultStep, finishRun, isRotatedHere, refreshRotationsQuickly, setVaultStep, setVaultUnchecked, showAccessRemoved, useRotationStore, type AccessRemovalKind, type OtherRotationsSummary, type VaultRotationStep,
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

const NO_ROTATIONS: VaultRotation[] = []

/** Missing or outdated data must never read as "nothing left to rotate". */
const isKnown = (query: { data?: unknown; isError: boolean }) => query.data !== undefined && !query.isError

/** Removal rotations committed within the backend's retention window. */
function useRecentRemovalRotations(enabled: boolean) {
  const query = useQuery({
    queryKey: [...rotationsQueryKey, 'recent'],
    queryFn: ({ signal }) => listRecentRotations(signal),
    select: (rotations) => rotations.filter((rotation) => rotation.reasons.length > 0),
    ...rotationListPolicy,
    enabled,
  })
  return { recent: query.data ?? NO_ROTATIONS, known: isKnown(query) }
}

function useOtherVaultRotations(enabled: boolean) {
  const { t } = useTranslation()
  const accessToken = useAuthStore((state) => state.accessToken)
  const organizationId = organizationIdFromAccessToken(accessToken)
  const query = useQuery({
    queryKey: otherVaultsQueryKey,
    queryFn: ({ signal }) => listOtherVaultRotations(signal),
    ...rotationListPolicy,
    enabled,
  })
  const items = query.data
  const rotatorIds = useMemo(() => [...new Set((items ?? []).flatMap((item) => item.rotatorMemberIds))], [items])
  const unfinished = useMemo(() => (items ?? [])
    .filter((item) => item.pendingVaultCount + item.vaultsWithoutRotatorCount > 0), [items])
  const directoryIds = useMemo(() => [...rotatorIds, ...unfinished
    .filter((item) => item.principalType !== 'Agent').map((item) => item.principalId)], [rotatorIds, unfinished])
  const directory = useOrganizationMemberDirectory(organizationId, directoryIds, enabled)
  const members = useQuery({
    queryKey: [...ORGANIZATION_MEMBERS_QUERY_KEY, organizationId ?? 'session'],
    queryFn: getOrganizationMembers,
    staleTime: 30_000,
    enabled: enabled && organizationId !== null && rotatorIds.length > 0,
  }).data
  const summary = useMemo<OtherRotationsSummary | null>(() => {
    // Counts are opaque per removed principal; one Vault may carry several, so the largest is the safe figure.
    const waitingCount = Math.max(0, ...(items ?? []).map((item) => item.pendingVaultCount))
    const orphanedCount = Math.max(0, ...(items ?? []).map((item) => item.vaultsWithoutRotatorCount))
    if (waitingCount === 0 && orphanedCount === 0) return null
    const permissions = new Map((members ?? []).map((member) => [member.userId, member.effectivePermissions]))
    return {
      waitingCount,
      orphanedCount,
      rotators: [...new Set(rotatorIds.map((id) => directory.nameById[id] ?? t('audit.unknownUser')))],
      permissionMissing: rotatorIds.length > 0
        && rotatorIds.every((id) => permissions.has(id) && (permissions.get(id)! & PERMISSION_VAULT_MANAGE) === 0),
    }
  }, [directory.nameById, items, members, rotatorIds, t])
  const principalIds = useMemo(() => new Set(unfinished.map((item) => item.principalId)), [unfinished])
  const removedNames = useMemo(() => unfinished.map((item) => item.principalName?.trim() || directory.nameById[item.principalId])
    .filter((name) => name !== undefined), [directory.nameById, unfinished])
  return { summary, removedNames, principalIds, known: isKnown(query) }
}

/** `inbox` ignores what the dialog currently shows: the reminder follows the authoritative lists only. */
export function useKeyRotationOverview(view: 'dialog' | 'inbox' = 'dialog') {
  const canRotate = useCanRotateKeys()
  const pending = usePendingRotations(canRotate)
  const memberVaults = useMemberSyncStore((state) => state.vaults)
  const manualVaultIds = useRotationStore((state) => view === 'inbox' ? null : state.manualVaultIds)
  const manual = useRotationStore((state) => view === 'dialog' && state.manualVaultIds !== null && !state.joinsPending)
  const steps = useRotationStore((state) => state.steps)
  const stepRotationIds = useRotationStore((state) => state.stepRotationIds)
  const running = useRotationStore((state) => state.running)
  const runRemoved = useRotationStore((state) => view === 'inbox' ? null : state.runRemoved)
  const rotations = useMemo(() => pending.data ?? [], [pending.data])
  const { recent, known: recentKnown } = useRecentRemovalRotations(canRotate)
  // Asked even without an own rotation: this list has no time window, the recent one does.
  const { summary: otherVaults, removedNames: removedElsewhere, principalIds, known: othersKnown } = useOtherVaultRotations(canRotate)
  // Own Vaults already rotated for a removal that other Members still have to finish elsewhere.
  const ownFinished = useMemo(() => recent.filter((rotation) =>
    rotation.reasons.some((reason) => principalIds.has(reason.principalId))), [principalIds, recent])
  const pendingByVault = useMemo(() => new Map(rotations.map((rotation) => [rotation.vaultId, rotation])), [rotations])

  const rows = useMemo<RotationVaultRow[]>(() => {
    const ids = manual ? manualVaultIds ?? [] : [...new Set([
      ...rotations.map((rotation) => rotation.vaultId), ...ownFinished.map((rotation) => rotation.vaultId),
      ...(manualVaultIds ?? []), ...(view === 'inbox' ? [] : Object.keys(steps)),
    ])]
    return ids.map((id) => {
      // A Vault whose name is not decrypted yet must stay listed, or the rotation would look complete without it.
      const metadata = memberVaults.get(id)?.metadata
      const rotation = pendingByVault.get(id)
      const superseded = (steps[id] === 'done' || steps[id] === 'unchecked') && rotation && !isRotatedHere({ steps, stepRotationIds }, rotation)
      const step = superseded ? 'pending' : steps[id] ?? (manualVaultIds?.includes(id) || rotation ? 'pending' : 'done')
      return {
        id, name: metadata?.name ?? shortenKey(id), step,
        icon: presentationIconReference(metadata?.icon ?? null) ?? DEFAULT_VAULT_ICON, color: metadata?.color ?? DEFAULT_VAULT_COLOR,
      }
    })
  }, [manual, manualVaultIds, memberVaults, ownFinished, pendingByVault, rotations, stepRotationIds, steps, view])

  const removedNames = useRemovedPrincipalNames(useMemo(() => [...rotations, ...ownFinished], [ownFinished, rotations]))
  return {
    canRotate,
    rotations,
    recent,
    removedNames: [...new Set([...(runRemoved ?? []), ...removedNames, ...removedElsewhere])],
    others: manual ? null : otherVaults,
    known: isKnown(pending) && recentKnown && othersKnown,
    pendingFailed: pending.data === undefined && pending.isError,
    retryPending: pending.refetch,
    pendingByVault,
    rows,
    ready: rows.filter((row) => row.step === 'pending' || row.step === 'failed' || row.step === 'unchecked'),
    running,
    manual,
    memberVaultIds: [...memberVaults.keys()],
  }
}

/**
 * Rotates the given Vaults one after another, only on the user's explicit
 * action. A manual rotation first starts (or joins) the Vault's requirement.
 * The first failure stops the run; that Vault keeps its current keys. A Vault
 * whose keys switched but could not be read back only repeats that check.
 */
export function useRotateVaults() {
  const queryClient = useQueryClient()
  return useCallback(async (
    rows: readonly RotationVaultRow[],
    pendingByVault: ReadonlyMap<string, VaultRotation>,
    runRemoved: string[],
  ) => {
    const { privateKey, userId } = useAuthStore.getState()
    if (!privateKey || !userId || useRotationStore.getState().running) return
    const owner = unlockSessionSignal(privateKey)
    useRotationStore.setState({ running: true, runRemoved })
    let completed = false
    try {
      const organizationId = authenticatedOrganizationId()
      for (const { id: vaultId, step } of rows) {
        const check = step === 'unchecked' ? useRotationStore.getState().checks[vaultId] : undefined
        setVaultStep(vaultId, check ? 'check' : 'prepare')
        try {
          if (check) {
            await check(memberKeyFor(privateKey), owner.signal)
          } else {
            const rotationId = pendingByVault.get(vaultId)?.id ?? (await startRotation(vaultId, owner.signal)).id
            bindVaultStep(vaultId, rotationId)
            await rotateVault({
              organizationId, memberId: userId, memberKey: memberKeyFor(privateKey), vaultId, rotationId,
              signal: owner.signal, onStep: (next) => setVaultStep(vaultId, next),
            })
          }
          setVaultStep(vaultId, 'done')
          await queryClient.invalidateQueries({ queryKey: keyHistoryQueryKey(vaultId) })
        } catch (error) {
          if (error instanceof RotationUncheckedError) setVaultUnchecked(vaultId, error.check)
          else setVaultStep(vaultId, 'failed')
          return
        }
      }
      completed = true
    } finally {
      owner.release()
      const refreshed = queryClient.invalidateQueries({ queryKey: rotationsQueryKey })
      // Only lists read after the run may say that nothing is left; a Vault can turn up while it is running.
      if (completed) await refreshed
      finishRun()
      await Promise.all([refreshed, queryClient.invalidateQueries({ queryKey: VAULTS_QUERY_KEY })])
      // A committed rotation raises the Member retention floor; a sync pass then takes a fresh snapshot.
      emitRealtimeHint('vault-sync')
    }
  }, [queryClient])
}

/** The backend creates the rotations after it accepts the removal; with its retries that can take well over 6 s. */
const REMOVAL_LOOKUP_DELAYS_MS = [0, 500, 1_000, 1_500, 2_000, 2_500, 2_500, 2_500, 2_500, 2_500, 2_500]

/**
 * After an Agent or Member loses access, offers the rotation that removal
 * requires, once the backend lists a Vault this principal leaves to rotate.
 * If none shows up in time, the Inbox card still picks up a later one.
 */
export function useAccessRemovedPrompt() {
  const queryClient = useQueryClient()
  const canRotate = useCanRotateKeys()
  return useCallback(async (kind: AccessRemovalKind, principalId: string, name: string) => {
    const { privateKey } = useAuthStore.getState()
    if (!canRotate || !privateKey) return
    const owner = unlockSessionSignal(privateKey)
    refreshRotationsQuickly()
    const requiresRotation = async () => {
      const [pending, others] = await Promise.all([
        queryClient.fetchQuery({
          queryKey: pendingRotationsQueryKey, queryFn: ({ signal }) => listPendingRotations(signal), staleTime: 0, retry: false,
        }),
        queryClient.fetchQuery({
          queryKey: otherVaultsQueryKey, queryFn: ({ signal }) => listOtherVaultRotations(signal), staleTime: 0, retry: false,
        }),
      ])
      return pending.some((rotation) => rotation.reasons.some((reason) => reason.principalId === principalId))
        || others.some((item) => item.principalId === principalId && item.pendingVaultCount + item.vaultsWithoutRotatorCount > 0)
    }
    try {
      for (const delay of REMOVAL_LOOKUP_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delay))
        if (owner.signal.aborted) return
        const required = await requiresRotation().catch((error: unknown) => {
          if (isRotationForbidden(error)) throw error
          return false
        })
        if (required && !owner.signal.aborted) {
          refreshRotationsQuickly()
          showAccessRemoved(kind, name)
          return
        }
      }
    } catch (error) {
      if (!isRotationForbidden(error)) throw error
    } finally {
      owner.release()
    }
  }, [canRotate, queryClient])
}

/** An unread card would be reported as seen to the backend, which does not know its id. */
const ALWAYS_READ = new Date(0).toISOString()

export interface RotationNotification {
  id: string
  type: 'key_rotation_required' | 'key_rotation_completed'
  category: string
  titleKey: string
  metadata: Record<string, string>
  /** Empty when only other Vaults are left: their list carries no date. */
  occurredAt: string
  readAt: string
  actionState: string
}

/**
 * Inbox cards derived from the authoritative rotation lists; there is no
 * backend notification for rotation. Read-marked so the card never reports a
 * synthetic id as seen.
 */
export function useRotationNotifications(): RotationNotification[] {
  const { canRotate, rotations, recent, removedNames, others, known, ready, rows } = useKeyRotationOverview('inbox')
  const recentNames = useRemovedPrincipalNames(recent)
  const memberVaults = useMemberSyncStore((state) => state.vaults)
  return useMemo(() => {
    if (!canRotate) return []
    const vaultNames = (ids: string[]) => [...new Set(ids.flatMap((id) => memberVaults.get(id)?.metadata?.name ?? []))].join(', ')
    if (rotations.length > 0 || others) {
      const occurredAt = [...rotations, ...recent].map((rotation) => rotation.triggeredAt).sort()[0] ?? ''
      const ownLeft = rows.some((row) => row.step !== 'done')
      return [{
        id: 'key-rotation-required', type: 'key_rotation_required', titleKey: 'key_rotation',
        // What only others can rotate stays visible, but asks nothing of this user.
        ...(ownLeft ? { category: 'actionRequired', actionState: 'pending' } : { category: 'update', actionState: 'waiting' }),
        metadata: {
          ...(removedNames.length ? { removed: removedNames.join(', ') } : {}),
          vaults: vaultNames(rows.filter((row) => row.step !== 'done').map((row) => row.id)),
          ready: String(ready.length),
          ...(others?.rotators.length ? { waitingFor: others.rotators.join(', ') } : {}),
          ...(others?.waitingCount === 0 && !ownLeft ? { orphaned: 'true' } : {}),
        },
        occurredAt, readAt: ALWAYS_READ,
      }]
    }
    if (recent.length === 0 || !known) return []
    const occurredAt = recent.map((rotation) => rotation.committedAt ?? rotation.triggeredAt).sort().at(-1)!
    return [{
      id: 'key-rotation-completed', type: 'key_rotation_completed', category: 'update', titleKey: 'key_rotation',
      metadata: {
        ...(recentNames.length ? { removed: recentNames.join(', ') } : {}),
        vaults: vaultNames(recent.map((rotation) => rotation.vaultId)),
        startedAt: recent.map((rotation) => rotation.triggeredAt).sort()[0],
      },
      occurredAt, readAt: ALWAYS_READ, actionState: 'resolved',
    }]
  }, [canRotate, known, memberVaults, others, ready.length, recent, recentNames, removedNames, rotations, rows])
}

/** Rotation cards the backend notification summary cannot count. */
export function pendingRotationCount(items: readonly RotationNotification[]): number {
  return items.filter((item) => item.actionState === 'pending').length
}
