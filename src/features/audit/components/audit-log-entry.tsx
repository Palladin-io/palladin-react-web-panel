import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Icon } from '../../../shared/components/icon'
import { Tooltip } from '../../../shared/components/tooltip'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { middleEllipsis } from '../../../shared/lib/middle-ellipsis'
import type { AuditLogItem } from '../api/audit-api'
import { auditEventConfig } from './audit-event-config'
import type { AuditEntryLogin } from '../use-org-audit-resource-names'

export interface AuditLogEntryProps {
  item: AuditLogItem
  /** Agent display name resolved by the caller (backend audit rows carry only the id). */
  agentName?: string
  /** Human/system actor resolved from local structural state. */
  actorName?: string
  /** Entry display label resolved from the unlocked client-side member index. */
  entryName?: string
  /** False when the Entry is locked, deleted or no longer readable by this member. */
  entryAvailable?: boolean
  /** Login decrypted from the same Entry ID; never sent to or stored by the backend. */
  entryLogin?: AuditEntryLogin
  /** Vault display name resolved by the caller — drives the vault chip. */
  vaultName?: string
  /** Show the entry chip — off on the Entry Logs tab where the entry is fixed. */
  showEntry?: boolean
  /** Show the vault chip — on only in the global log; off where the vault is implicit. */
  showVault?: boolean
  /** Hairline divider above the row (every row except the first in a list). */
  withDivider?: boolean
  /** Transitional legacy fallback; opaque canonical surfaces disable it. */
  allowDenormalizedNames?: boolean
  /** Agent's request reason, decrypted client-side for the grant behind this event. */
  reason?: string
}

/**
 * Unified audit log row (Variant B) — left colour border, event icon tile, a
 * primary sentence with a timestamp, and a wrapping chip row of context. Driven
 * entirely by a backend `AuditLogItem`; the canonical row reused across the
 * Entry Logs tab and (future) Vault/Agent/global audit views, so styling lives
 * here and nowhere else.
 */
export function AuditLogEntry({
  item,
  agentName,
  actorName,
  entryName,
  entryAvailable,
  entryLogin,
  vaultName,
  showEntry = true,
  showVault = false,
  withDivider = false,
  allowDenormalizedNames = false,
  reason,
}: AuditLogEntryProps) {
  const { t } = useTranslation()
  const cfg = auditEventConfig(item.eventType)
  const agent = agentName ?? (item.agentId ? shortenKey(item.agentId) : t('audit.unknownAgent'))
  const entry = entryName ?? (item.entryId ? shortenKey(item.entryId) : t('audit.unknownEntry'))
  // Sentence slots. Names are never a raw id/public key — they fall back to a
  // localised "unknown"/"unnamed". `agent` is the caller-resolved agent (its own
  // action for grant/credential, the target for agent lifecycle); `object` is
  // the named resource the action targets (vault/entry/org/api-key).
  //
  // `actor` (the WHO) is resolved by `actorType`: agent-initiated events use the
  // agent's name; user/system events use `actorName` and NEVER fall back to
  // `agentName` — otherwise "{actor} blocked agent {agent}" would render the
  // blocked agent as its own blocker ("Claude blocked agent Claude").
  const slots: SentenceSlots = {
    agent,
    actor:
      item.actorType === 'externalRecipient'
        ? t('audit.externalRecipient')
        : item.actorType === 'agent'
        ? agent
        : actorName ?? (item.userId ? shortenKey(item.userId) : t('audit.unknownUser')),
    entry,
    object: resolveObject(
      item,
      t,
      item.entryId ? entry : undefined,
      item.vaultId ? vaultName : undefined,
      allowDenormalizedNames,
    ),
  }

  const primary = buildPrimary(item.eventType, t, slots)
  const chips = buildChips(item, t, {
    entryAvailable,
    entryLogin: showEntry ? entryLogin : undefined,
    vaultName: showVault ? vaultName : undefined,
  })

  return (
    <div
      className={`flex items-center gap-2.5 px-4 py-3.5 ${
        withDivider ? 'border-t border-[var(--cv-divider)]' : ''
      }`}
      style={{ borderLeft: `3px solid ${cfg.color}` }}
    >
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
        style={{ background: cfg.bg, border: `1px solid ${cfg.border}` }}
      >
        <Icon name={cfg.icon} size={16} style={{ color: cfg.color }} />
      </div>
      <p className="min-w-0 flex-1 truncate text-ui font-normal leading-snug text-[var(--cv-t2)]">
        {primary}
      </p>
      <div className="flex shrink-0 items-center gap-1.5">
        {chips.map((chip, i) => (
          <MetadataBadge key={i} color={chip.color} className={chip.hideWhenNarrow ? '@max-[56rem]:hidden' : ''}>
            {chip.icon ? <Icon name={chip.icon} size={11} /> : null}
            {chip.full ? (
              <Tooltip content={chip.full} always>
                <span tabIndex={0} className="rounded-sm focus-visible:outline focus-visible:outline-1">
                  <span aria-hidden="true">{chip.text}</span>
                  <span className="sr-only">{chip.fullLabel ?? chip.full}</span>
                </span>
              </Tooltip>
            ) : (
              <span className={chip.iconOnlyWhenNarrow ? '@max-[56rem]:sr-only' : undefined}>{chip.text}</span>
            )}
          </MetadataBadge>
        ))}
        {reason ? <ReasonBadge eventType={item.eventType} reason={reason} /> : null}
      </div>
      <time
        className="shrink-0 text-micro tabular-nums text-[var(--cv-t3)]"
        dateTime={item.createdAt}
        title={formatAbsolute(item.createdAt)}
      >
        {formatAuditTime(item.createdAt)}
      </time>
    </div>
  )
}

/**
 * The sentence keeps priority over chips. On lists narrower than 56rem the
 * login/vault chips hide and method chips become icons; the reason shows a
 * teaser on wide lists, the word "Reason" on medium ones and only the icon on
 * narrow ones. The full text is always one hover/focus away.
 */
function ReasonBadge({ eventType, reason }: { eventType: string; reason: string }) {
  const { t } = useTranslation()
  const label = t(eventType === 'credential.accessed' ? 'audit.reason.access' : 'audit.reason.request')
  return (
    <Tooltip content={`${label}: ${reason}`} always className="min-w-0">
      <MetadataBadge tabIndex={0} className="max-w-[13rem] focus-visible:outline focus-visible:outline-1">
        <Icon name="chat" size={11} />
        <span className="hidden min-w-0 truncate @min-[56rem]:inline">{reason}</span>
        <span className="hidden @min-[40rem]:inline @min-[56rem]:hidden">{t('audit.reason.short')}</span>
        <span className="sr-only">{`${label}: ${reason}`}</span>
      </MetadataBadge>
    </Tooltip>
  )
}

interface Chip {
  icon?: string
  text: string
  /** Full value shown on hover/focus when `text` was shortened. */
  full?: string
  /** Full accessible chip text when it differs from `full` (e.g. a "current" suffix). */
  fullLabel?: string
  color?: string
  hideWhenNarrow?: boolean
  iconOnlyWhenNarrow?: boolean
}

function fitted(value: string): Pick<Chip, 'text' | 'full'> {
  const text = middleEllipsis(value)
  return text === value ? { text } : { text, full: value }
}

function buildChips(
  item: AuditLogItem,
  t: TFunction,
  options: { entryAvailable?: boolean; entryLogin?: AuditEntryLogin; vaultName?: string },
): Chip[] {
  const chips: Chip[] = []

  if (item.entryId && options.entryAvailable !== false && options.entryLogin) {
    const login = fitted(options.entryLogin.login)
    chips.push({
      icon: 'person',
      hideWhenNarrow: true,
      text: t(options.entryLogin.current ? 'audit.entryLoginCurrent' : 'audit.entryLogin', { login: login.text }),
      ...(login.full ? {
        full: options.entryLogin.login,
        fullLabel: t(options.entryLogin.current ? 'audit.entryLoginCurrent' : 'audit.entryLogin', { login: options.entryLogin.login }),
      } : {}),
    })
  }

  // Vault chip — only in the global log, where rows span vaults; resolved name
  // passed by the caller, skipped when unknown (never a raw id).
  if (options.vaultName && item.vaultId) {
    chips.push({ icon: 'shield', text: options.vaultName, hideWhenNarrow: true })
  }

  if (item.metadata.grantType?.toLowerCase() === 'full') {
    chips.push({ icon: 'vault', text: t('audit.chip.full'), iconOnlyWhenNarrow: true })
  }

  const method = METHOD_PRESENTATION[item.metadata.method?.toLowerCase() ?? '']
  if (method) {
    chips.push({ icon: method.icon, text: t(method.labelKey), iconOnlyWhenNarrow: true })
  }

  return chips
}

const METHOD_PRESENTATION: Record<string, { icon: string; labelKey: string }> = {
  get: { icon: 'visibility', labelKey: 'audit.method.get' },
  exec: { icon: 'terminal', labelKey: 'audit.method.exec' },
  inject: { icon: 'input', labelKey: 'audit.method.inject' },
}

interface SentenceSlots {
  /** Who performed the action (human, or the agent for agent-initiated events). */
  actor: string
  /** The agent involved — its own action (grant/credential) or the target (lifecycle). */
  agent: string
  /** Entry label (grant/credential sentences). */
  entry: string
  /** Named resource the action targets: vault / entry / org / api-key. */
  object: string
}

/** Resolve the event object from caller-provided local names. Legacy metadata
 *  is available only behind an explicit transitional opt-in. */
function resolveObject(
  item: AuditLogItem,
  t: TFunction,
  entryName?: string,
  vaultName?: string,
  allowDenormalizedNames = true,
): string {
  return (
    entryName ??
    vaultName ??
    (item.eventType.startsWith('apikey.') ? item.metadata.keyName : undefined) ??
    (allowDenormalizedNames ? item.metadata.name : undefined) ??
    t('audit.object.unnamed')
  )
}

// Private-use sentinels injected in place of the interpolation values, so the
// translated sentence can be split back into text + name segments without
// re-parsing the i18n template — the names render bold, the rest stays normal.
const ACTOR_TOKEN = String.fromCharCode(0xe000)
const AGENT_TOKEN = String.fromCharCode(0xe001)
const ENTRY_TOKEN = String.fromCharCode(0xe002)
const OBJECT_TOKEN = String.fromCharCode(0xe003)
const TOKEN_SPLITTER = new RegExp(
  `([${ACTOR_TOKEN}${AGENT_TOKEN}${ENTRY_TOKEN}${OBJECT_TOKEN}])`,
)

function buildPrimary(
  eventType: string,
  t: TFunction,
  slots: SentenceSlots,
): ReactNode {
  const key = `audit.sentence.${SENTENCE_KEY[eventType] ?? 'unknown'}`
  const template = t(key, {
    actor: ACTOR_TOKEN,
    agent: AGENT_TOKEN,
    entry: ENTRY_TOKEN,
    object: OBJECT_TOKEN,
    defaultValue: t(auditEventConfig(eventType).labelKey),
  })
  const byToken: Record<string, string> = {
    [ACTOR_TOKEN]: slots.actor,
    [AGENT_TOKEN]: slots.agent,
    [ENTRY_TOKEN]: slots.entry,
    [OBJECT_TOKEN]: slots.object,
  }
  return template.split(TOKEN_SPLITTER).map((part, i) => {
    if (part in byToken) return <Name key={i}>{byToken[part]}</Name>
    if (!part) return null
    return <Fragment key={i}>{part}</Fragment>
  })
}

/** Bold, high-contrast emphasis for the actor/asset names inside a sentence. */
function Name({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-[var(--cv-t1)]">{children}</span>
}

/** Maps a dotted event type to the camelCase suffix of its sentence i18n key. */
const SENTENCE_KEY: Record<string, string> = {
  'entry-share.created': 'entryShareCreated',
  'entry-share.delivered': 'entryShareDelivered',
  'entry-share.confirmed': 'entryShareConfirmed',
  'entry-share.protection-changed': 'entryShareProtectionChanged',
  'entry-share.expired': 'entryShareExpired',
  'entry-share.revoked': 'entryShareRevoked',
  'entry-share.ended': 'entryShareEnded',
  'entry-share.source-access-removed': 'entryShareSourceAccessRemoved',
  'auth.login-failed': 'loginFailed',
  'credential.accessed': 'credentialAccessed',
  'credential.access-denied': 'credentialAccessDenied',
  'grant.requested': 'grantRequested',
  'grant.created': 'grantCreated',
  'grant.approved': 'grantApproved',
  'grant.denied': 'grantDenied',
  'grant.revoked': 'grantRevoked',
  'grant.consumed': 'grantConsumed',
  'grant.expired': 'grantExpired',
  'grant.superseded': 'grantSuperseded',
  'agent.enrolled': 'agentEnrolled',
  'agent.blocked': 'agentBlocked',
  'agent.reactivated': 'agentReactivated',
  'agent.deleted': 'agentDeleted',
  'vault.created': 'vaultCreated',
  'vault.updated': 'vaultUpdated',
  'vault.deleted': 'vaultDeleted',
  'vault.exported': 'vaultExported',
  'entry.created': 'entryCreated',
  'entry.updated': 'entryUpdated',
  'entry.deleted': 'entryDeleted',
  'apikey.created': 'apikeyCreated',
  'apikey.activated': 'apikeyActivated',
  'apikey.revoked': 'apikeyRevoked',
  'apikey.deleted': 'apikeyDeleted',
  'org.created': 'orgCreated',
  'org.updated': 'orgUpdated',
  'org.member-invited': 'orgMemberInvited',
  'org.invitation-resent': 'orgInvitationResent',
  'org.invitation-cancelled': 'orgInvitationCancelled',
  'org.invitation-role-changed': 'orgInvitationRoleChanged',
  'user.signed-up': 'userSignedUp',
  'account.setup-completed': 'accountSetupCompleted',
  'account.recovery-completed': 'accountRecoveryCompleted',
}

function formatAuditTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatAbsolute(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
