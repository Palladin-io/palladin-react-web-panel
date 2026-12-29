import { api } from '../../../shared/api/client'
import type { McpCallDetailsEnvelope } from '../../../shared/crypto/mcp-call-details'

/**
 * Audit event identifiers (dot-notation) — mirror the backend
 * `AuditEventType` constants. Kept as a closed union so the row component and
 * the event-type filter can exhaustively map icon/colour/label per event.
 */
export const AUDIT_EVENT_TYPES = [
  'auth.login-failed',
  'credential.accessed',
  'credential.access-denied',
  'grant.requested',
  'grant.created',
  'grant.approved',
  'grant.denied',
  'grant.revoked',
  'grant.consumed',
  'grant.expired',
  'grant.superseded',
  'grant.updated',
  'agent.enrolled',
  'agent.blocked',
  'agent.reactivated',
  'agent.deleted',
  'agent.owner-changed',
  'agent.guardian-added',
  'agent.guardian-removed',
  'agent.vault-shown',
  'agent.vault-hidden',
  'vault.created',
  'vault.updated',
  'vault.deleted',
  'vault.exported',
  'entry.created',
  'entry.updated',
  'entry.deleted',
  'entry-share.created',
  'entry-share.delivered',
  'entry-share.confirmed',
  'entry-share.protection-changed',
  'entry-share.expired',
  'entry-share.revoked',
  'entry-share.ended',
  'entry-share.source-access-removed',
  'apikey.created',
  'apikey.activated',
  'apikey.revoked',
  'apikey.deleted',
  'org.created',
  'org.updated',
  'org.member-invited',
  'org.invitation-resent',
  'org.invitation-cancelled',
  'org.invitation-role-changed',
  'org.member-joined',
  'org.member-removed',
  'org.member-role-changed',
  'audit.export.requested',
  'agent-submission.submitted',
  'agent-submission.approved',
  'agent-submission.denied',
  'agent-submission.used',
  'agent-submission.rewrapped',
  'agent-submission.rewrap-source-served',
  'agent-submission.restored',
  'agent-submission.purged',
  'user.signed-up',
  'account.setup-completed',
  'account.recovery-completed',
  'mcp.tool-called',
  'mcp.tool-failed',
  'mcp.tool-denied',
  'mcp.connected',
  'mcp.reconnected',
  'mcp.reconnect-required',
  'mcp.reconnect-failed',
  'mcp.token-refreshed',
  'mcp.catalog-changed',
  'mcp.catalog-approved',
  'mcp.catalog-rejected',
  'mcp.tool-classification-changed',
  'mcp.settings-changed',
] as const

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number]

/** Who performed the action — backend `AuditActorType` (camelCase JSON). */
export const AUDIT_ACTOR_TYPES = ['user', 'agent', 'system', 'externalRecipient'] as const
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number]

/**
 * One audit row from `GET /api/vaults/{id}/audit-logs` (`AuditLogListItem`).
 * No secrets, other ciphertext or presentation names are accepted here, with one
 * exception: the write-time `agentName`. Agent names are server-visible anyway, so
 * a deleted agent (absent from the directory) keeps that name. Every other label
 * is resolved from authorized client state; the projection drops the remaining
 * legacy denormalized fields so they never become a presentation fallback.
 *
 * `encryptedDetails` is the Agent-sealed MCP call envelope, opaque to the server
 * and passed verbatim to the crypto core; only Vault members receive it.
 *
 * `eventType` is a string so a future backend event type
 * never collapses the whole page; the row component falls back to a neutral
 * presentation for anything outside `AUDIT_EVENT_TYPES`.
 */

export interface AuditLogItem {
  id: string
  eventType: string
  actorType: string
  metadata: Record<string, string>
  createdAt: string
  userId?: string | null
  agentId?: string | null
  vaultId?: string | null
  entryId?: string | null
  /** Write-time agent name; shown only when the agent directory no longer has the agent. */
  agentName?: string | null
  encryptedDetails?: McpCallDetailsEnvelope | null
}

export interface GetVaultAuditLogsParams {
  /** Comma-joined event types — backend `actions` filter (`IN`). */
  actions?: string
  /** Comma-joined agent ids (`IN`). */
  agentId?: string
  /** Comma-joined acting-user ids (human actors, `IN`). */
  userId?: string
  entryId?: string
  /** Inclusive lower bound (`YYYY-MM-DD` or ISO instant). */
  from?: string
  /** Inclusive upper bound (`YYYY-MM-DD` or ISO instant). */
  to?: string
  cursor?: string
  pageSize?: number
}

/**
 * Org-scoped audit log filters (`GET /api/audit-logs`). The vault is itself a
 * filter dimension here (`vaultId`). The multi-value filters (`vaultId`,
 * `agentId`, `userId`, `eventType`) are comma-joined CSV strings the backend
 * reads as an `IN (...)` filter — built from the UI multi-selects via
 * `csvParam`. Empty selection → omit the param.
 */
export interface GetOrgAuditLogsParams {
  /** Comma-joined vault ids (`IN`). */
  vaultId?: string
  /** Comma-joined agent ids (`IN`). */
  agentId?: string
  /** Comma-joined acting-user ids (human actors, `IN`). */
  userId?: string
  entryId?: string
  /** Comma-joined event types (`IN`). */
  eventType?: string
  from?: string
  to?: string
  cursor?: string
  pageSize?: number
}

export interface AuditLogPage {
  items: AuditLogItem[]
  nextCursor: string | null
}

/**
 * The backend binds `from`/`to` to NodaTime `Instant` — a bare `YYYY-MM-DD`
 * from the native date input fails model binding with a 400. The date is
 * deliberately interpreted as the user's LOCAL wall-clock day and converted
 * to UTC (from = local midnight, to = local 23:59:59), so "from July 4" in
 * CEST reaches the API as 2026-07-03T22:00:00Z — the user's calendar day,
 * not the UTC one.
 */
function dateParamToInstant(value: string, endOfDay: boolean): string {
  const iso = value.includes('T')
    ? value
    : new Date(`${value}T${endOfDay ? '23:59:59' : '00:00:00'}`).toISOString()
  // NodaTime's Instant binder rejects fractional seconds — strip milliseconds.
  return iso.replace(/\.\d{3}Z$/, 'Z')
}

/** Minimal structural projection: names are resolved from authorized client
 * state. Preserve every row and actor discriminator without inventing System. */
function projectAuditLogPage(page: AuditLogPage): AuditLogPage {
  return {
    nextCursor: page.nextCursor ?? null,
    items: page.items.map(({ id, eventType, actorType, userId, agentId, agentName, vaultId, entryId, metadata, createdAt, encryptedDetails }) => ({
      id, eventType, actorType, userId, agentId, vaultId, entryId,
      ...(typeof agentName === 'string' && agentName ? { agentName } : {}),
      ...(encryptedDetails ? { encryptedDetails } : {}),
      metadata: metadata ?? {}, createdAt,
    })),
  }
}

export async function getVaultAuditLogs(
  vaultId: string,
  params: GetVaultAuditLogsParams = {},
): Promise<AuditLogPage> {
  const searchParams = new URLSearchParams()
  if (params.actions) searchParams.set('actions', params.actions)
  if (params.agentId) searchParams.set('agentId', params.agentId)
  if (params.userId) searchParams.set('userId', params.userId)
  if (params.entryId) searchParams.set('entryId', params.entryId)
  if (params.from) searchParams.set('from', dateParamToInstant(params.from, false))
  if (params.to) searchParams.set('to', dateParamToInstant(params.to, true))
  if (params.cursor) searchParams.set('cursor', params.cursor)
  if (params.pageSize) searchParams.set('pageSize', String(params.pageSize))

  const raw = await api
    .get(`api/vaults/${vaultId}/audit-logs`, { searchParams })
    .json<AuditLogPage>()
  return projectAuditLogPage(raw)
}

/**
 * Org-wide audit log, newest-first — backs the global Audit Log screen.
 * Same row shape and parsing guarantees as the vault-scoped endpoint.
 */
export async function getOrgAuditLogs(
  params: GetOrgAuditLogsParams = {},
): Promise<AuditLogPage> {
  const searchParams = new URLSearchParams()
  if (params.vaultId) searchParams.set('vaultId', params.vaultId)
  if (params.agentId) searchParams.set('agentId', params.agentId)
  if (params.userId) searchParams.set('userId', params.userId)
  if (params.entryId) searchParams.set('entryId', params.entryId)
  if (params.eventType) searchParams.set('eventType', params.eventType)
  if (params.from) searchParams.set('from', dateParamToInstant(params.from, false))
  if (params.to) searchParams.set('to', dateParamToInstant(params.to, true))
  if (params.cursor) searchParams.set('cursor', params.cursor)
  if (params.pageSize) searchParams.set('pageSize', String(params.pageSize))

  const raw = await api.get('api/audit-logs', { searchParams }).json<AuditLogPage>()
  return projectAuditLogPage(raw)
}

export type GetAgentAuditLogsParams = Pick<GetOrgAuditLogsParams, 'eventType' | 'from' | 'to' | 'cursor' | 'pageSize'>

/**
 * One Agent's log (`GET /api/agents/{id}/audit-logs`): readable by its owner, guardians and administrators without
 * AuditView. Narrower than the org log, so it filters only by event type and dates.
 */
export async function getAgentAuditLogs(agentId: string, params: GetAgentAuditLogsParams = {}): Promise<AuditLogPage> {
  const searchParams = new URLSearchParams()
  if (params.eventType) searchParams.set('eventType', params.eventType)
  if (params.from) searchParams.set('from', dateParamToInstant(params.from, false))
  if (params.to) searchParams.set('to', dateParamToInstant(params.to, true))
  if (params.cursor) searchParams.set('cursor', params.cursor)
  if (params.pageSize) searchParams.set('pageSize', String(params.pageSize))
  const raw = await api.get(`api/agents/${encodeURIComponent(agentId)}/audit-logs`, { searchParams }).json<AuditLogPage>()
  return projectAuditLogPage(raw)
}

export interface AuditExportStatus {
  jobId: string
  status: string
  rowCount: number | null
  downloadable: boolean
}

/** Queue an async CSV export with the same filters as the list. Returns the job id. */
export async function requestAuditExport(params: {
  vaultId?: string
  agentId?: string
  userId?: string
  eventType?: string
  from?: string
  to?: string
}): Promise<string> {
  const body: Record<string, unknown> = {}
  if (params.vaultId) body.vaultId = params.vaultId
  if (params.agentId) body.agentId = params.agentId
  if (params.userId) body.userId = params.userId
  if (params.eventType) body.eventType = params.eventType
  if (params.from) body.from = dateParamToInstant(params.from, false)
  if (params.to) body.to = dateParamToInstant(params.to, true)
  const res = await api.post('api/audit-logs/export', { json: body }).json<{ jobId: string }>()
  return res.jobId
}

export async function getAuditExport(jobId: string): Promise<AuditExportStatus> {
  return api.get(`api/audit-logs/export/${jobId}`).json<AuditExportStatus>()
}

export async function getAuditExportDownloadUrl(jobId: string): Promise<string> {
  const res = await api
    .get(`api/audit-logs/export/${jobId}/download`)
    .json<{ downloadUrl: string }>()
  return res.downloadUrl
}

/**
 * The person an event is about: a membership event's member, or the guardian or owner of a guardianship event
 * (the new owner, else the one the Agent was left without).
 */
export function auditSubjectMemberId(item: Pick<AuditLogItem, 'metadata'>): string | undefined {
  const { metadata } = item
  return metadata.memberId ?? metadata.guardianId ?? metadata.newOwnerId ?? metadata.previousOwnerId
}
