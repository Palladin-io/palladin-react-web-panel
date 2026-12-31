import { shortenKey } from '../../shared/lib/shorten-key'
import { agentTypeLabelKey } from '../agents/components/agent-presentation'
import { grantMethodLabelKeys } from '../grants'
import type { NotificationItem } from './notifications-api'

/**
 * Client-side presentation for Notification Center cards.
 *
 * The backend sends structural metadata. A preceding local resolver enriches
 * a transient item from unlocked/authenticated caches. This module turns it into the visual
 * pieces of a card — header avatar, name, subtitle and detail rows. It is PURE
 * DATA (no JSX/hooks) so it is trivial to unit-test and the card component owns
 * all rendering + localisation.
 *
 * A notification card is an IMMUTABLE LOG of an event, not a live control panel:
 * the title + card colour carry the meaning of the event, so there is no live
 * status pill that would claim to reflect the resource's CURRENT state.
 *
 * Forward-compatible: an unknown `type` falls back to a generic card that just
 * carries the `titleKey` with no rows.
 */

/**
 * A detail row value:
 * - `text`   → a plain string value (tooltip + truncate); `'—'` when absent;
 *              `full` is the whole value behind a shortened `text`
 * - `entry`  → entry label with an optional "· vault" suffix
 */
export type DetailRowValue =
  | { kind: 'text'; text: string; full?: string }
  | { kind: 'entry'; entry: string; vault: string | null; typeLabelKey?: string; link?: { vaultId: string; entryId: string } }
  | { kind: 'agent'; name: string | null; linkId: string | null }
  | { kind: 'date'; iso: string }
  | { kind: 'i18n'; key: string }
  | { kind: 'i18nList'; keys: string[] }
  | { kind: 'site'; host: string }
  /** Wraps, because a cut host can hide where it really points. */
  | { kind: 'host'; host: string }
  | { kind: 'mcpServer'; name: string; host: string; entry: { vaultId: string; entryId: string } | null }

/** One labelled detail row inside a card. */
export interface DetailRow {
  /** i18n key for the muted label column. */
  labelKey: string
  value: DetailRowValue
}

/** Avatar treatment for the card header. */
export type CardHeaderIcon =
  | {
      kind: 'agent'
      agentName: string | null
      agentId: string | null
      agentIconKey: string | null
      agentIconColor: string | null
    }
  | { kind: 'glyph'; glyph: string; tone: 'red' | 'amber' | 'teal' | 'grey' }

export interface CardPresentation {
  header: CardHeaderIcon
  /**
   * Bold card title = the localized **type name** (e.g. "New agent", "Access
   * request"). i18n key, resolved by the card. Matches mobile's
   * `notificationTitle` (title=type, agent/context moves to the subtitle).
   */
  titleKey: string
  /**
   * Subtitle under the title — carries the agent name + context. i18n key with
   * an `{ agent }` placeholder; the card resolves `t(subtitleKey, { agent })`.
   */
  subtitleKey: string
  /** Agent name for the subtitle, or `null` to use {@link subtitleAgentFallbackKey}. */
  subtitleAgent: string | null
  /**
   * i18n key the card uses for the agent placeholder when `subtitleAgent` is
   * null — `grants.unknownAgent` for agent-centric cards, the softer
   * `notifications.agentSoftFallback` for grant/credential cards.
   */
  subtitleAgentFallbackKey: string
  rows: DetailRow[]
}

/** An access request for an MCP server: a `grant_pending` item whose pending grant has the type `mcpAccess`. */
export const MCP_ACCESS_PENDING = 'mcp_access_pending'
/** A `submission_pending` item whose verified submission is an MCP server. */
export const MCP_SUBMISSION_PENDING = 'mcp_submission_pending'

const FALLBACK = '—'

function meta(item: NotificationItem, key: string): string | undefined {
  return item.metadata?.[key] || undefined
}

/**
 * Labelled text row that ALWAYS renders — missing values show the em-dash
 * placeholder (mirrors org-grants `reason ?? '—'`) so every card keeps its four
 * rows instead of collapsing.
 */
function textRow(labelKey: string, text: string | undefined): DetailRow {
  return { labelKey, value: { kind: 'text', text: text ?? FALLBACK } }
}

/** Convenience: a text row sourced directly from a metadata key (with `—`). */
function metaRow(item: NotificationItem, labelKey: string, key: string): DetailRow {
  return textRow(labelKey, meta(item, key))
}

/** Delivery channels by name; a value without a known channel stays as sent. */
function methodsRow(item: NotificationItem): DetailRow {
  const keys = grantMethodLabelKeys(meta(item, 'methods'))
  return keys.length > 0
    ? { labelKey: 'notifications.card.rowMethods', value: { kind: 'i18nList', keys } }
    : metaRow(item, 'notifications.card.rowMethods', 'methods')
}

function mcpHostRow(item: NotificationItem): DetailRow {
  const host = meta(item, 'mcpHost')
  return host ? { labelKey: 'notifications.card.rowMcpHost', value: { kind: 'host', host } } : textRow('notifications.card.rowMcpHost', undefined)
}

function agentRow(item: NotificationItem): DetailRow {
  return { labelKey: 'notifications.card.rowAgent', value: {
    kind: 'agent', name: meta(item, 'agentName') ?? null, linkId: meta(item, 'agentLinkId') ?? null,
  } }
}

function agentTypeRow(item: NotificationItem): DetailRow {
  const type = meta(item, 'agentType')
  const key = type ? agentTypeLabelKey(type) : null
  return key ? i18nRow('notifications.card.rowType', key) : textRow('notifications.card.rowType', type)
}

function failureRow(item: NotificationItem): DetailRow {
  return i18nRow('notifications.card.rowReason', failureLabelKey(meta(item, 'errorHint')))
}

function failureLabelKey(errorHint: string | undefined): string | undefined {
  switch (errorHint) {
    case 'login_rejected': return 'notifications.failure.loginRejected'
    case 'auth_failed': return 'notifications.failure.authFailed'
    case 'manual': return 'notifications.failure.manual'
    default: return undefined
  }
}

function dateRow(labelKey: string, iso: string | undefined): DetailRow {
  return iso ? { labelKey, value: { kind: 'date', iso } } : textRow(labelKey, undefined)
}

function websiteRow(item: NotificationItem): DetailRow {
  const host = meta(item, 'submissionSite')
  return host ? { labelKey: 'notifications.card.rowWebsite', value: { kind: 'site', host } } : textRow('notifications.card.rowWebsite', undefined)
}

/** Entry label, linked when this device knows the Entry, with the Vault unless the card names it in its own row. */
function entryRow(item: NotificationItem, withVault = true): DetailRow {
  const vaultId = meta(item, 'vaultId')
  const entryId = meta(item, 'entryLinkId')
  const ungrantableType = meta(item, 'entryUngrantableType')
  return { labelKey: 'notifications.card.rowEntry', value: {
    kind: 'entry', entry: meta(item, 'entryLabel') ?? FALLBACK, vault: withVault ? meta(item, 'vaultName') ?? null : null,
    ...(ungrantableType ? { typeLabelKey: `entries.type.${ungrantableType}` } : {}),
    ...(vaultId && entryId ? { link: { vaultId, entryId } } : {}),
  } }
}

function mcpServerRow(item: NotificationItem): DetailRow {
  const name = meta(item, 'mcpServer')
  const vaultId = meta(item, 'vaultId')
  const entryId = meta(item, 'entryId')
  return name ? { labelKey: 'notifications.card.rowMcpServer', value: {
    kind: 'mcpServer', name, host: meta(item, 'mcpHost') ?? '', entry: vaultId && entryId ? { vaultId, entryId } : null,
  } } : textRow('notifications.card.rowMcpServer', undefined)
}

/** "host · ip"; a long host is shortened so that it does not push the IP off the row. */
function hostIpRow(item: NotificationItem): DetailRow {
  const host = meta(item, 'host')
  const ip = meta(item, 'ip')
  const join = (shownHost: string | undefined) => [shownHost, ip].filter(Boolean).join(' · ')
  const text = join(host && shortenKey(host, 12, 8))
  const full = join(host)
  if (!text) return textRow('notifications.card.rowHostIp', undefined)
  return { labelKey: 'notifications.card.rowHostIp', value: { kind: 'text', text, ...(full === text ? {} : { full }) } }
}

function i18nRow(labelKey: string, key: string | undefined): DetailRow {
  return key ? { labelKey, value: { kind: 'i18n', key } } : textRow(labelKey, undefined)
}

function submissionKindLabelKey(kind: string | undefined): string | undefined {
  return kind === '1' ? 'submissions.kindNew' : kind === '2' ? 'submissions.kindUpdate' : undefined
}

function submissionTypeLabelKey(entryType: string | undefined): string | undefined {
  return entryType === '1' ? 'submissions.typeCredential' : entryType === '0' ? 'submissions.typeKey'
    : entryType === '5' ? 'mcp.type' : undefined
}

/**
 * Build the visual card presentation for a notification. Pure — no hooks/JSX —
 * so it is trivial to unit-test against fixed metadata.
 */
/** Localized type-name i18n key per type — the CARD TITLE (matches mobile). */
export function notificationTypeNameKey(type: string): string {
  switch (type) {
    case 'key_rotation_required':
      return 'rotation.recommended'
    case 'key_rotation_completed':
      return 'rotation.card.doneTitle'
    case 'entry_share_received':
      return 'notifications.type.entryShareReceived'
    case 'grant_pending':
      return 'notifications.type.grantPending'
    case 'agent_pending':
      return 'notifications.type.agentPending'
    case 'agent_approved':
      return 'notifications.type.agentApproved'
    case 'agent_deactivated':
      return 'notifications.type.agentDeactivated'
    case 'grant_revoked':
      return 'notifications.type.grantRevoked'
    case 'grant_approved':
      return 'notifications.type.grantApproved'
    case 'grant_denied':
      return 'notifications.type.grantDenied'
    case 'credential_stale':
      return 'notifications.type.credentialStale'
    case 'submission_pending':
      return 'notifications.type.submissionPending'
    case 'submission_resolved':
      return 'notifications.type.submissionResolved'
    case 'submission_approved':
      return 'notifications.type.submissionApproved'
    case 'submission_denied':
      return 'notifications.type.submissionDenied'
    case MCP_ACCESS_PENDING:
      return 'notifications.type.mcpAccessPending'
    case MCP_SUBMISSION_PENDING:
      return 'notifications.type.mcpSubmissionPending'
    case 'mcp_catalog_pending':
      return 'notifications.type.mcpCatalogPending'
    case 'mcp_reconnect_required':
      return 'notifications.type.mcpReconnectRequired'
    case 'mcp_reconnected':
      return 'notifications.type.mcpReconnected'
    default:
      return 'notifications.type.generic'
  }
}

export function notificationCardPresentation(
  item: NotificationItem,
): CardPresentation {
  const agentName = meta(item, 'agentName') ?? null
  const agentId = meta(item, 'agentId') ?? null
  const agentIconKey = meta(item, 'agentIconKey') ?? null
  const agentIconColor = meta(item, 'agentIconColor') ?? null

  // Title = the localized type name (e.g. "New agent"). Subtitle = agent +
  // context. Two agent fallback keys mirror mobile: the softer "An agent"
  // (SOFT) for grant/credential cards, "Unknown agent" (UNKNOWN) for
  // agent-centric cards (an agent registered via `search` has no name).
  const titleKey = notificationTypeNameKey(item.type)
  const SOFT = 'notifications.agentSoftFallback'
  const UNKNOWN = 'grants.unknownAgent'

  // Every card shows FOUR fixed rows per type (missing values → em-dash) so
  // the grid stays uniform and never collapses.
  switch (item.type) {
    case 'key_rotation_required':
    case 'key_rotation_completed': {
      const active = item.type === 'key_rotation_required'
      const ready = meta(item, 'ready')
      const waiting = active && ready === '0' && meta(item, 'waitingFor')
      const orphaned = Boolean(meta(item, 'orphaned'))
      return {
        header: { kind: 'glyph', glyph: 'lock_reset', tone: active ? 'amber' : 'teal' },
        titleKey,
        subtitleKey: !active ? 'rotation.allDone' : waiting ? 'rotation.card.waiting' : orphaned ? 'rotation.card.orphaned' : ready === '0' ? 'rotation.card.running'
          : ready === '1' ? 'rotation.card.ready_one' : 'rotation.card.readyMany',
        subtitleAgent: ready ?? null,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          metaRow(item, 'rotation.reason', 'removed'),
          metaRow(item, 'rotation.card.vaults', 'vaults'),
          ...(active ? [
            metaRow(item, 'rotation.card.readyCount', 'ready'),
            ready === '0' ? metaRow(item, 'rotation.card.waitingFor', 'waitingFor') : i18nRow('rotation.card.tip', 'rotation.card.tipText'),
          ] : [
            dateRow('rotation.card.started', meta(item, 'startedAt')),
            dateRow('rotation.card.finished', item.occurredAt),
          ]),
        ],
      }
    }
    case 'entry_share_received':
      return {
        header: { kind: 'glyph', glyph: 'check_circle', tone: 'teal' },
        titleKey,
        subtitleKey: 'notifications.sub.entryShareReceived',
        subtitleAgent: null,
        subtitleAgentFallbackKey: 'audit.externalRecipient',
        rows: [
          entryRow(item, false),
          metaRow(item, 'notifications.card.rowUsername', 'entryUsername'),
          metaRow(item, 'notifications.card.rowVault', 'vaultName'),
          dateRow('notifications.card.rowReceivedAt', item.occurredAt),
        ],
      }

    case 'grant_pending':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.grantPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          entryRow(item),
          metaRow(item, 'notifications.card.rowUsername', 'entryUsername'),
          methodsRow(item),
          metaRow(item, 'notifications.card.rowReason', 'reason'),
        ],
      }

    case 'agent_pending':
      return {
        header: { kind: 'glyph', glyph: 'smart_toy', tone: 'teal' },
        titleKey,
        subtitleKey: 'notifications.sub.agentPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: UNKNOWN,
        rows: [
          agentRow(item),
          agentTypeRow(item),
          metaRow(item, 'notifications.card.rowHost', 'host'),
          metaRow(item, 'notifications.card.rowIp', 'ip'),
        ],
      }

    case 'agent_approved':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.agentApproved',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: UNKNOWN,
        rows: [
          agentRow(item),
          agentTypeRow(item),
          hostIpRow(item),
          metaRow(item, 'notifications.card.rowBy', 'actorName'),
        ],
      }

    case 'agent_deactivated':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.agentDeactivated',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: UNKNOWN,
        rows: [
          agentRow(item),
          agentTypeRow(item),
          hostIpRow(item),
          metaRow(item, 'notifications.card.rowBy', 'actorName'),
        ],
      }

    case 'credential_stale':
      return {
        header: { kind: 'glyph', glyph: 'error', tone: 'red' },
        titleKey,
        subtitleKey: 'notifications.sub.credentialStale',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          entryRow(item),
          metaRow(item, 'notifications.card.rowUsername', 'entryUsername'),
          failureRow(item),
          hostIpRow(item),
        ],
      }

    case 'grant_approved':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.grantUpdate',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          entryRow(item),
          methodsRow(item),
          metaRow(item, 'notifications.card.rowReason', 'reason'),
          metaRow(item, 'notifications.card.rowBy', 'actorName'),
        ],
      }

    // Backend no longer emits grant_revoked, but a historical row must still
    // render as an immutable log (no actions, no pill) rather than crash.
    case 'grant_revoked':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.grantUpdate',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          entryRow(item),
          metaRow(item, 'notifications.card.rowUsername', 'entryUsername'),
          metaRow(item, 'notifications.card.rowReason', 'reason'),
          metaRow(item, 'notifications.card.rowBy', 'actorName'),
        ],
      }

    case 'grant_denied':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.grantUpdate',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          entryRow(item),
          methodsRow(item),
          textRow('notifications.card.rowReason', meta(item, 'denyReason') ?? meta(item, 'reason')),
          metaRow(item, 'notifications.card.rowBy', 'actorName'),
        ],
      }

    case MCP_ACCESS_PENDING:
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.mcpAccessPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          mcpServerRow(item),
          mcpHostRow(item),
          metaRow(item, 'notifications.card.rowMcpScope', 'mcpScope'),
          metaRow(item, 'notifications.card.rowReason', 'reason'),
        ],
      }

    case 'mcp_reconnect_required':
    case 'mcp_reconnected': {
      const isRequired = item.type === 'mcp_reconnect_required'
      return {
        header: isRequired ? { kind: 'glyph', glyph: 'key_off', tone: 'red' } : { kind: 'glyph', glyph: 'link', tone: 'teal' },
        titleKey,
        // The service itself can end a sign-in, so there is not always an Agent to name.
        subtitleKey: agentId ? `notifications.sub.${isRequired ? 'mcpReconnectRequired' : 'mcpReconnected'}` : 'notifications.sub.mcpReconnectRequiredBySystem',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          mcpServerRow(item),
          mcpHostRow(item),
          i18nRow('notifications.card.rowMcpStatus', isRequired ? 'mcp.status.reconnectRequired' : 'mcp.status.connected'),
          metaRow(item, 'notifications.card.rowVault', 'vaultName'),
        ],
      }
    }

    case 'mcp_catalog_pending':
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.mcpCatalogPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          mcpServerRow(item),
          mcpHostRow(item),
          metaRow(item, 'notifications.card.rowMcpChanges', 'mcpChanges'),
          metaRow(item, 'notifications.card.rowVault', 'vaultName'),
        ],
      }

    case MCP_SUBMISSION_PENDING:
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: 'notifications.sub.mcpSubmissionPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [
          mcpServerRow(item),
          mcpHostRow(item),
          metaRow(item, 'notifications.card.rowMcpTools', 'mcpTools'),
          metaRow(item, 'notifications.card.rowVault', 'vaultName'),
        ],
      }

    case 'submission_pending':
    case 'submission_resolved':
    case 'submission_approved':
    case 'submission_denied': {
      const kindRow = i18nRow('notifications.card.rowSubmissionKind', submissionKindLabelKey(meta(item, 'submissionKind')))
      const isDecided = item.type === 'submission_approved' || item.type === 'submission_denied'
      return {
        header: { kind: 'agent', agentName, agentId, agentIconKey, agentIconColor },
        titleKey,
        subtitleKey: item.type === 'submission_resolved' ? 'notifications.sub.submissionResolved' : 'notifications.sub.submissionPending',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: isDecided
          ? [entryRow(item), kindRow, websiteRow(item), metaRow(item, 'notifications.card.rowBy', 'actorName')]
          : [
              entryRow(item),
              kindRow,
              i18nRow('notifications.card.rowType', submissionTypeLabelKey(meta(item, 'submissionEntryType'))),
              websiteRow(item),
            ],
      }
    }

    default:
      // Unknown future type — generic title, agent name (or soft fallback).
      return {
        header: { kind: 'glyph', glyph: 'notifications', tone: 'grey' },
        titleKey: 'notifications.type.generic',
        subtitleKey: 'notifications.sub.generic',
        subtitleAgent: agentName,
        subtitleAgentFallbackKey: SOFT,
        rows: [],
      }
  }
}
