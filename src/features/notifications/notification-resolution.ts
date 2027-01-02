import type { Agent } from '../agents'
import { ungrantableEntryType, type DecryptedMemberVault } from '../vaults/sync/member-sync-store'
import type { NotificationItem } from './notifications-api'
import type { NotificationPayload } from './notification-types'

/** Structural submission row from the authorized submissions list. */
export interface SubmissionResolutionSource {
  agentId: string
  agentName: string
  submissionKind: number
  entryType: number
  target: { vaultId?: string; entryId?: string }
  /** Entry name from the locally verified payload. */
  label?: string
  /** Host from the locally verified payload, when the reviewer can open it. */
  site?: string
}

interface ResolutionSources {
  vaults: ReadonlyMap<string, DecryptedMemberVault>
  agents: ReadonlyMap<string, Agent>
  submissions?: ReadonlyMap<string, SubmissionResolutionSource>
  /** Current and former organization members from the shared directory. */
  memberNames?: Readonly<Record<string, string>>
}

function resolvedMetadata(
  metadata: Record<string, string>,
  sources: ResolutionSources,
  type: string,
): Record<string, string> {
  const next = { ...metadata }
  const submission = metadata.submissionId ? sources.submissions?.get(metadata.submissionId) : undefined
  if (submission) {
    next.agentId ??= submission.agentId
    next.submissionKind = String(submission.submissionKind)
    next.submissionEntryType = String(submission.entryType)
    if (submission.target.vaultId && submission.target.entryId) {
      next.vaultId ??= submission.target.vaultId
      next.entryId ??= submission.target.entryId
    }
    if (submission.label) next.entryLabel = submission.label
  }
  const vault = next.vaultId ? sources.vaults.get(next.vaultId) : undefined
  const entry = next.entryId ? vault?.entries.get(next.entryId) : undefined
  const agent = next.agentId ? sources.agents.get(next.agentId) : undefined

  if (vault?.metadata?.name) next.vaultName = vault.metadata.name
  if (entry && !entry.corrupt && entry.payload?.memberLabel) {
    next.entryLabel = entry.payload.memberLabel
    next.entryLinkId = entry.entryId
    if (entry.payload.username) next.entryUsername = entry.payload.username
  }
  if (type.startsWith('submission_')) {
    const site = submission?.site ?? (entry && !entry.corrupt ? entry.payload?.urlDomain : undefined)
    if (site) next.submissionSite = site
  }
  const ungrantableType = ungrantableEntryType(sources.vaults, next.vaultId ?? '', next.entryId)
  if (ungrantableType) next.entryUngrantableType = ungrantableType
  if (agent) next.agentLinkId = agent.agentId
  if (agent?.name) next.agentName = agent.name
  else if (submission?.agentName) next.agentName = submission.agentName
  if (agent?.type) next.agentType = agent.type
  if (agent?.lastHostname) next.host = agent.lastHostname
  if (agent?.lastIp) next.ip = agent.lastIp
  if (agent?.iconKey) next.agentIconKey = agent.iconKey
  if (agent?.iconColor) next.agentIconColor = agent.iconColor
  else if (agent) delete next.agentIconColor
  if (type === 'agent_approved' && agent?.enrolledByName) next.actorName = agent.enrolledByName
  if (type === 'agent_deactivated' && agent?.deactivatedByName) next.actorName = agent.deactivatedByName
  const decidedByName = metadata.decidedBy ? sources.memberNames?.[metadata.decidedBy] : undefined
  if (decidedByName) next.actorName = decidedByName
  return next
}

export function resolveNotificationItem(
  item: NotificationItem,
  sources: ResolutionSources,
): NotificationItem {
  return { ...item, metadata: resolvedMetadata(item.metadata ?? {}, sources, item.type) }
}

export function resolveNotificationPayload(
  payload: NotificationPayload,
  sources: ResolutionSources,
): NotificationPayload {
  return { ...payload, data: resolvedMetadata(payload.data, sources, payload.type) }
}

/** Toast "Open" target: a pending submission opens its review, an MCP connection its server, everything else the Inbox. */
export function notificationOpenTarget(payload: NotificationPayload):
  | { to: '/inbox'; search: { review: string } }
  | { to: '/vaults/$vaultId/entries/$entryId'; params: { vaultId: string; entryId: string } }
  | { to: '/inbox' } {
  const { vaultId, entryId } = payload.data
  if ((payload.type === 'mcp_reconnect_required' || payload.type === 'mcp_reconnected') && vaultId && entryId) {
    return { to: '/vaults/$vaultId/entries/$entryId', params: { vaultId, entryId } }
  }
  if (payload.type === 'submission_pending') {
    const submissionId = payload.data.submissionId ?? payload.subjectId
    return { to: '/inbox', search: { review: submissionId } }
  }
  return { to: '/inbox' }
}

export function notificationDeepLink(item: NotificationItem):
  | { to: '/agents/$agentId'; params: { agentId: string } }
  | { to: '/vaults/$vaultId'; params: { vaultId: string }; search: { tab: 'agents'; grant?: string } }
  | { to: '/vaults/$vaultId/entries/$entryId'; params: { vaultId: string; entryId: string }; search?: { tab: 'sharing' } }
  | null {
  const { agentId, vaultId, entryId, grantId } = item.metadata ?? {}
  if (item.type === 'submission_pending' || item.type === 'submission_resolved' || item.type === 'submission_denied') return null
  if (item.type === 'entry_share_received') {
    return vaultId && entryId
      ? { to: '/vaults/$vaultId/entries/$entryId', params: { vaultId, entryId }, search: { tab: 'sharing' } }
      : null
  }
  if (item.type.startsWith('agent_') && agentId) {
    return { to: '/agents/$agentId', params: { agentId } }
  }
  if (item.type.startsWith('grant_') && vaultId) {
    return {
      to: '/vaults/$vaultId',
      params: { vaultId },
      search: grantId ? { tab: 'agents', grant: grantId } : { tab: 'agents' },
    }
  }
  if (vaultId && entryId) {
    return { to: '/vaults/$vaultId/entries/$entryId', params: { vaultId, entryId } }
  }
  return null
}
