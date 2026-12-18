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
  /** Host from the locally verified payload, when the reviewer can open it. */
  site?: string
}

interface ResolutionSources {
  vaults: ReadonlyMap<string, DecryptedMemberVault>
  agents: ReadonlyMap<string, Agent>
  submissions?: ReadonlyMap<string, SubmissionResolutionSource>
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
    const targetEntry = submission.target.vaultId && submission.target.entryId
      ? sources.vaults.get(submission.target.vaultId)?.entries.get(submission.target.entryId)
      : undefined
    const site = submission.site
      ?? (targetEntry && !targetEntry.corrupt ? targetEntry.payload?.urlDomain : undefined)
    if (site) next.submissionSite = site
  }
  const vault = metadata.vaultId ? sources.vaults.get(metadata.vaultId) : undefined
  const entry = metadata.entryId ? vault?.entries.get(metadata.entryId) : undefined
  const agent = next.agentId ? sources.agents.get(next.agentId) : undefined

  if (vault?.metadata?.name) next.vaultName = vault.metadata.name
  if (entry && !entry.corrupt && entry.payload?.memberLabel) next.entryLabel = entry.payload.memberLabel
  const ungrantableType = ungrantableEntryType(sources.vaults, metadata.vaultId ?? '', metadata.entryId)
  if (ungrantableType) next.entryUngrantableType = ungrantableType
  if (agent?.name) next.agentName = agent.name
  else if (submission?.agentName) next.agentName = submission.agentName
  if (agent?.type) next.agentType = agent.type
  if (agent?.publicKeyPrefix && agent.publicKeySuffix) {
    next.agentPublicKeyHint = `${agent.publicKeyPrefix}…${agent.publicKeySuffix}`
  }
  if (agent?.lastHostname) next.host = agent.lastHostname
  if (agent?.lastIp) next.ip = agent.lastIp
  if (agent?.iconKey) next.agentIconKey = agent.iconKey
  if (agent?.iconColor) next.agentIconColor = agent.iconColor
  else if (agent) delete next.agentIconColor
  if (type === 'agent_approved' && agent?.enrolledByName) next.actorName = agent.enrolledByName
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
  if (item.type === 'submission_pending' || item.type === 'submission_resolved') return null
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
