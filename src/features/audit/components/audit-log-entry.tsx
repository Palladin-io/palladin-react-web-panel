import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { INTERACTIVE_BADGE_CLASSES, METADATA_BADGE_CLASSES } from '../../../shared/lib/styles'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { Icon } from '../../../shared/components/icon'
import { Tooltip } from '../../../shared/components/tooltip'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { middleEllipsis } from '../../../shared/lib/middle-ellipsis'
import { auditSubjectMemberId, type AuditLogItem } from '../api/audit-api'
import { auditEventConfig } from './audit-event-config'
import { mcpAuditDetails, mcpAuditValues } from './mcp-audit-presentation'
import { EntityIconFrame } from '../../../shared/components/entity-icon-frame'
import { AgentAvatar, type Agent } from '../../agents'
// Direct component imports: the vaults barrel loads page modules with store side effects.
import { VaultIconCircle } from '../../vaults/components/vault-icon-circle'
import { VaultPresentationIcon } from '../../vaults/components/vault-presentation-icon'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../../vaults/components/vault-presentation'
import { ChipOverflowRow } from './chip-overflow-row'
import type { AuditEntryIcon, AuditEntryLogin, AuditVaultIcon } from '../use-org-audit-resource-names'
import type { AuditMcpCallDetails } from '../use-audit-mcp-call-details'

export interface AuditLogEntryProps {
  item: AuditLogItem
  /** Agent display name resolved by the caller (backend audit rows carry only the id). */
  agentName?: string
  /** Human/system actor resolved from local structural state. */
  actorName?: string
  /** Member whose account a failed sign-in targeted, resolved locally. */
  targetUserName?: string
  /** Member a membership event is about, resolved through the member directory. */
  memberName?: string
  /** Entry display label resolved from the unlocked client-side member index. */
  entryName?: string
  /** False when the Entry is locked, deleted or no longer readable by this member. */
  entryAvailable?: boolean
  /** True when the agent directory still has the agent, named or not; a deleted agent never links. */
  agentLinkable?: boolean
  /** True only for a live Entry the member can open; a deleted Entry keeps its label but never links. */
  entryLinkable?: boolean
  /** True only for a Vault present in member state; a fallback ID label never links. */
  vaultLinkable?: boolean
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
  /** Name of an MCP tool for its keyed reference; a shortened reference when this member cannot read it. */
  resolveToolName?: (toolRef: string) => string
  /** Tool name and arguments the Agent sealed for this MCP call, opened on this device. */
  mcpCallDetails?: AuditMcpCallDetails
  /** Identity icons from already loaded client state, shown inside the chips. */
  icons?: AuditRowIcons
}

export interface AuditRowIcons {
  agent?: Agent
  entry?: AuditEntryIcon
  vault?: AuditVaultIcon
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
  targetUserName,
  memberName,
  entryName,
  entryAvailable,
  agentLinkable = false,
  entryLinkable = false,
  vaultLinkable = false,
  entryLogin,
  vaultName,
  showEntry = true,
  showVault = false,
  withDivider = false,
  allowDenormalizedNames = false,
  reason,
  resolveToolName: resolveCatalogToolName = shortenKey,
  mcpCallDetails,
  icons = {},
}: AuditLogEntryProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  const toggleDetails = () => setDetailsOpen((open) => !open)
  const cfg = auditEventConfig(item.eventType)
  // The opened details are verified against this row's toolRef, so their name is authoritative for it.
  const resolveToolName = (toolRef: string) => mcpCallDetails?.status === 'opened' && toolRef === item.metadata.toolRef
    ? mcpCallDetails.details.tool
    : resolveCatalogToolName(toolRef)
  // Agent names are not secret, so a deleted agent keeps its write-time name from the row.
  const agent = agentName ?? item.agentName ?? (item.agentId ? shortenKey(item.agentId) : t('audit.unknownAgent'))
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
        : item.actorType === 'system'
        ? t('audit.systemActor')
        : actorName ?? (item.userId ? shortenKey(item.userId) : t('audit.unknownUser')),
    entry,
    member: memberName ?? t('audit.unknownUser'),
    object: item.eventType === 'auth.login-failed' ? targetUserName ?? t('audit.unknownUser') : resolveObject(
      item,
      t,
      item.entryId ? entry : undefined,
      item.vaultId ? vaultName : undefined,
      allowDenormalizedNames,
    ),
  }

  const primary = buildPrimary(sentenceKey(item), item.eventType, t, slots, mcpAuditValues(item.metadata, t, resolveToolName))
  // Deleted or unresolved agents, entries and vaults never link; their labels may still be shown.
  const allLinks = detailLinks(item, navigate)
  const links: DetailLinks = {
    ...allLinks,
    agent: agentLinkable ? allLinks.agent : undefined,
    entry: entryLinkable ? allLinks.entry : undefined,
    vault: vaultLinkable ? allLinks.vault : undefined,
  }
  const chips = buildChips(item, t, slots, {
    links,
    targetUserName,
    memberName,
    entryName: showEntry ? entryName : undefined,
    entryAvailable,
    showEntry,
    entryLogin,
    vaultName: showVault ? vaultName : undefined,
    icons,
  })

  const reasonChip = reason ? (
    <button
      type="button"
      aria-expanded={detailsOpen}
      aria-controls={detailsId}
      aria-label={t('audit.reason.short')}
      onClick={toggleDetails}
      className={`${METADATA_BADGE_CLASSES} ${INTERACTIVE_BADGE_CLASSES} min-w-0 max-w-full @min-[36rem]:max-w-[28rem] ${
        detailsOpen ? 'border-[var(--cv-t2)]' : ''
      }`}
    >
      <Icon name="chat" size={11} />
      <ChipDivider />
      {/* Wide lists preview the reason itself; narrow ones show only the word. */}
      <span className={detailsOpen ? '' : '@min-[36rem]:hidden'}>{t('audit.reason.short')}</span>
      <span className={`hidden min-w-0 truncate ${detailsOpen ? '' : '@min-[36rem]:inline'}`} aria-hidden="true">
        {reason}
      </span>
      <Icon
        name="expand_more"
        size={11}
        className={`transition-transform duration-200 motion-reduce:transition-none ${detailsOpen ? 'rotate-180' : ''}`}
      />
    </button>
  ) : null

  return (
    <div
      className={`flex items-start gap-2.5 px-4 py-3.5 ${
        withDivider ? 'border-t border-[var(--cv-divider)]' : ''
      }`}
      style={{ borderLeft: `3px solid ${cfg.color}` }}
    >
      <EntityIconFrame size={32} color={cfg.color}>
        <Icon name={cfg.icon} size={16} color={cfg.color} />
      </EntityIconFrame>
      <div className="@container min-w-0 flex-1">
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="min-w-0 text-ui font-normal leading-snug text-[var(--cv-t2)]">
            {primary}
          </p>
          <time
            className="shrink-0 text-micro tabular-nums text-[var(--cv-t3)]"
            dateTime={item.createdAt}
            title={formatAbsolute(item.createdAt)}
          >
            {formatAuditTime(item.createdAt)}
          </time>
        </div>
        <div className="flex items-start gap-2">
          <ChipOverflowRow>
            {chips.map((chip, i) => <AuditChip key={i} chip={chip} />)}
            {reasonChip}
          </ChipOverflowRow>
          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            aria-label={t('audit.details')}
            onClick={toggleDetails}
            className="flex min-h-badge w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--cv-t3)] transition-colors hover:bg-[var(--cv-card-hover)] hover:text-[var(--cv-t1)]"
          >
            <Icon
              name="expand_more"
              size={14}
              className={`transition-transform duration-200 motion-reduce:transition-none ${detailsOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
        <div
          id={detailsId}
          className="grid transition-all duration-200 ease-out motion-reduce:transition-none"
          style={{ gridTemplateRows: detailsOpen ? '1fr' : '0fr', opacity: detailsOpen ? 1 : 0 }}
          aria-hidden={!detailsOpen}
          inert={!detailsOpen}
        >
          <div className="min-h-0 overflow-hidden">
            <AuditDetailsZone
              reason={reason}
              reasonLabel={t(item.eventType === 'credential.accessed' ? 'audit.reason.access' : 'audit.reason.request')}
              mcpCallDetails={mcpCallDetails}
              fields={detailFields(item, t, slots, {
                resolveToolName,
                eventLabel: t(cfg.labelKey),
                links,
                targetUserName,
                memberName,
                entryName,
                entryAvailable,
                entryLogin,
                vaultName,
              })}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

interface DetailField {
  label: string
  value: string
  mono?: boolean
  /** Opens the related screen or the log narrowed to this value, as on mobile. */
  open?: () => void
}

const DETAIL_CELL_CLASSES =
  'min-w-0 border-b border-r border-[var(--cv-border)] [&:nth-child(2n)]:border-r-0 @min-[36rem]:[&:nth-child(2n)]:border-r @min-[36rem]:[&:nth-child(4n)]:border-r-0'

/** Two columns (four on wide lists) of cells with full separators, like the mobile details card. */
function DetailGrid({ fields }: { fields: DetailField[] }) {
  // Empty cells complete the last row so its separators line up; the extra ones exist only in the wide grid.
  const narrowFillers = fields.length % 2
  const wideFillers = (4 - (fields.length % 4)) % 4
  return (
    <dl className="-mb-px grid grid-cols-2 @min-[36rem]:grid-cols-4">
      {fields.map((field) => (
        <div key={field.label} className={field.open ? DETAIL_CELL_CLASSES : `${DETAIL_CELL_CLASSES} px-4 py-3`}>
          {field.open ? (
            <button
              type="button"
              onClick={field.open}
              className="flex h-full w-full cursor-pointer items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-[var(--cv-card-hover)]"
            >
              <DetailValue field={field} />
              <Icon name="chevron_right" size={14} className="shrink-0 text-[var(--cv-t3)]" />
            </button>
          ) : (
            <DetailValue field={field} />
          )}
        </div>
      ))}
      {Array.from({ length: wideFillers }, (_, i) => (
        <div
          key={`filler-${i}`}
          aria-hidden="true"
          className={`${DETAIL_CELL_CLASSES} ${i < narrowFillers ? '' : 'hidden @min-[36rem]:block'}`}
        />
      ))}
    </dl>
  )
}

function DetailValue({ field }: { field: DetailField }) {
  return (
    <div className="min-w-0 flex-1">
      <dt className="text-micro font-medium text-[var(--cv-t3)]">{field.label}</dt>
      <dd className={`mt-0.5 break-all text-meta text-[var(--cv-t1)] ${field.mono ? 'font-mono' : ''}`}>{field.value}</dd>
    </div>
  )
}

interface AuditDetailsZoneProps {
  reason?: string
  reasonLabel: string
  mcpCallDetails?: AuditMcpCallDetails
  fields: DetailField[]
}

/** Neutral sibling of DangerZone's geometry: the reason or call arguments first, then the row's properties below a full-width separator. */
function AuditDetailsZone({ reason, reasonLabel, mcpCallDetails, fields }: AuditDetailsZoneProps) {
  const { t } = useTranslation()
  const callArguments = hasMcpCallArguments(mcpCallDetails) ? mcpCallDetails : undefined
  const subtitle = reason ? reasonLabel : callArguments ? t('audit.mcpCall.arguments') : undefined
  return (
    <section className="mt-2.5 overflow-hidden rounded-xl border border-[var(--cv-border)] bg-[var(--cv-card-bg)]">
      <div className="border-b border-[var(--cv-border)] p-4">
        <p className="flex flex-wrap items-center gap-2 text-ui font-semibold">
          <span className="text-[var(--cv-t1)]">{t('audit.details')}</span>
          {subtitle ? (
            <>
              <span aria-hidden="true" className="text-[var(--cv-t3)]">|</span>
              <span className="text-[var(--cv-t2)]">{subtitle}</span>
            </>
          ) : null}
          {mcpCallDetails?.status === 'opened' && mcpCallDetails.details.truncated ? (
            <MetadataBadge>{t('audit.mcpCall.truncated')}</MetadataBadge>
          ) : null}
        </p>
        {reason ? (
          <p className="mt-3 whitespace-pre-wrap break-words text-meta leading-relaxed text-[var(--cv-t1)]">{reason}</p>
        ) : callArguments ? (
          <McpCallArguments details={callArguments} />
        ) : null}
      </div>
      <DetailGrid fields={fields} />
    </section>
  )
}

/** A call without arguments has nothing to show beyond the tool it names. */
function hasMcpCallArguments(details: AuditMcpCallDetails | undefined): details is AuditMcpCallDetails {
  if (!details) return false
  if (details.status === 'unavailable' || details.details.truncated) return true
  return Object.keys(details.details.arguments).length > 0
}

/** Arguments are Agent-supplied text: rendered only as a text node, never as markup. */
function McpCallArguments({ details }: { details: AuditMcpCallDetails }) {
  const { t } = useTranslation()
  if (details.status === 'unavailable') {
    return <p className="mt-3 text-meta text-[var(--cv-t3)]">{t('audit.mcpCall.unavailable')}</p>
  }
  const { arguments: args, truncated } = details.details
  return (
    <pre className="subtle-scrollbar mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-all font-mono text-meta leading-relaxed text-[var(--cv-t1)]">
      {truncated ? `${args}…` : JSON.stringify(args, null, 2)}
    </pre>
  )
}

interface DetailLinks {
  actor?: () => void
  event?: () => void
  agent?: () => void
  entry?: () => void
  vault?: () => void
}

function detailLinks(item: AuditLogItem, navigate: ReturnType<typeof useNavigate>): DetailLinks {
  const { agentId, userId, vaultId, entryId } = item
  return {
    actor: item.actorType === 'agent' && agentId
      ? () => void navigate({ to: '/audit', search: { agent: agentId } })
      : item.actorType === 'user' && userId
        ? () => void navigate({ to: '/audit', search: { user: userId } })
        : undefined,
    event: () => void navigate({ to: '/audit', search: { event: item.eventType } }),
    agent: agentId ? () => void navigate({ to: '/agents/$agentId', params: { agentId } }) : undefined,
    entry: vaultId && entryId
      ? () => void navigate({ to: '/vaults/$vaultId/entries/$entryId', params: { vaultId, entryId } })
      : undefined,
    vault: vaultId ? () => void navigate({ to: '/vaults/$vaultId', params: { vaultId } }) : undefined,
  }
}

interface DetailOptions {
  resolveToolName: (toolRef: string) => string
  eventLabel: string
  links: DetailLinks
  targetUserName?: string
  memberName?: string
  entryName?: string
  entryAvailable?: boolean
  entryLogin?: AuditEntryLogin
  vaultName?: string
}

/** Every property of the row, in the same order as the mobile details sheet. */
function detailFields(item: AuditLogItem, t: TFunction, slots: SentenceSlots, options: DetailOptions): DetailField[] {
  const { metadata } = item
  const fields: DetailField[] = [
    { label: t('audit.detail.who'), value: slots.actor, open: options.links.actor },
    { label: t('audit.detail.event'), value: options.eventLabel, open: options.links.event },
  ]
  const add = (labelKey: string, value: string | undefined, mono = false, open?: () => void) => {
    if (value) fields.push({ label: t(labelKey), value, mono, open })
  }
  if (item.actorType !== 'agent' && item.agentId) add('audit.detail.agent', slots.agent, false, options.links.agent)
  add('audit.detail.account', options.targetUserName)
  const isSelfMembership = item.actorType === 'user' && auditSubjectMemberId(item) === item.userId
  if (!isSelfMembership) add('audit.detail.member', options.memberName)
  add('audit.detail.role', metadata.newRoles ?? metadata.role)
  if (item.entryId) {
    add('audit.detail.entry', options.entryAvailable !== false && options.entryName
      ? options.entryName
      : t('audit.entryUnavailable', { id: shortenKey(item.entryId) }), false,
      options.entryAvailable !== false ? options.links.entry : undefined)
    if (options.entryAvailable !== false && options.entryLogin) {
      const { login, current } = options.entryLogin
      add('audit.detail.login', t(current ? 'audit.entryLoginCurrent' : 'audit.entryLogin', { login }))
    }
  }
  if (item.vaultId) add('audit.detail.vault', options.vaultName, false, options.links.vault)
  const method = METHOD_PRESENTATION[metadata.method?.toLowerCase() ?? '']
  if (method) add('audit.detail.method', t(method.labelKey))
  const scope = metadata.grantType?.toLowerCase()
  if (scope === 'full') add('audit.detail.scope', t('audit.chip.full'))
  if (scope === 'granular') add('audit.detail.scope', t('audit.scope.entry'))
  for (const { labelKey, value } of mcpAuditDetails(metadata, options.resolveToolName)) add(labelKey, value, true)
  if (item.eventType.startsWith('apikey.')) add('audit.detail.apiKey', metadata.keyName)
  if (item.eventType === 'vault.exported' && metadata.entryCount) {
    add('audit.detail.export', t('audit.chip.exportedEntries', { count: Number(metadata.entryCount) }))
  }
  if (item.eventType === 'audit.export.requested') {
    add('audit.detail.export', t(metadata.filtersUsed?.toLowerCase() === 'true' ? 'audit.chip.exportFiltered' : 'audit.chip.exportFull'))
  }
  if (metadata.shareId) add('audit.detail.sharing', shortenKey(metadata.shareId), true)
  add('audit.ipAddress', metadata.ipAddress, true)
  add('audit.host', metadata.hostname, true)
  fields.push({ label: t('audit.detail.when'), value: formatAbsolute(item.createdAt) })
  return fields
}

interface Chip {
  /** Opens the agent, entry or vault the chip names. */
  open?: () => void
  icon?: string
  /** Identity icon (agent avatar, entry or vault icon) shown instead of `icon`. */
  leading?: ReactNode
  text: string
  /** Full value shown on hover/focus when `text` was shortened. */
  full?: string
  /** Full accessible chip text when it differs from `full` (e.g. a "current" suffix). */
  fullLabel?: string
}

function fitted(value: string): Pick<Chip, 'text' | 'full'> {
  const text = middleEllipsis(value)
  return text === value ? { text } : { text, full: value }
}

const ACTOR_PRESENTATION: Record<string, Pick<Chip, 'icon'>> = {
  agent: { icon: 'smart_toy' },
  user: { icon: 'person' },
  system: { icon: 'settings' },
  externalRecipient: { icon: 'link' },
}

function AuditChip({ chip }: { chip: Chip }) {
  const lead = (
    <>
      {chip.leading ?? (chip.icon ? <Icon name={chip.icon} size={11} /> : null)}
      {chip.leading || chip.icon ? <ChipDivider /> : null}
    </>
  )
  if (chip.open) {
    return (
      <button type="button" onClick={chip.open} className={`${METADATA_BADGE_CLASSES} ${INTERACTIVE_BADGE_CLASSES}`}>
        {lead}
        {chip.full ? (
          <Tooltip content={chip.full} always>
            <span aria-hidden="true">{chip.text}</span>
            <span className="sr-only">{chip.fullLabel ?? chip.full}</span>
          </Tooltip>
        ) : chip.text}
      </button>
    )
  }
  return (
    <MetadataBadge>
      {lead}
      {chip.full ? (
        <Tooltip content={chip.full} always>
          <span tabIndex={0} className="rounded-sm focus-visible:outline focus-visible:outline-1">
            <span aria-hidden="true">{chip.text}</span>
            <span className="sr-only">{chip.fullLabel ?? chip.full}</span>
          </span>
        </Tooltip>
      ) : chip.text}
    </MetadataBadge>
  )
}

/** Full-height hairline between a chip's icon and its label. */
function ChipDivider() {
  return <span aria-hidden="true" className="-my-0.5 w-px shrink-0 self-stretch bg-[var(--cv-border)]" />
}

// Bare identity icons render at half this size, matching the 11px chip glyphs.
const CHIP_ICON_SIZE = 22

function named(value: string, presentation: Pick<Chip, 'icon'>): Chip {
  return { ...presentation, ...fitted(value) }
}

// Chip text stays neutral; only identity icons (agent, entry, vault) carry colour.
function buildChips(
  item: AuditLogItem,
  t: TFunction,
  slots: SentenceSlots,
  options: {
    links: DetailLinks
    targetUserName?: string
    memberName?: string
    entryName?: string
    entryAvailable?: boolean
    showEntry: boolean
    entryLogin?: AuditEntryLogin
    vaultName?: string
    icons: AuditRowIcons
  },
): Chip[] {
  const chips: Chip[] = []
  const { metadata } = item

  // Fixed order by chip type on every platform: agent, account, people, entry, login, vault, attributes; the reason goes last.
  const { agent, entry: entryIcon, vault: vaultIcon } = options.icons
  if (item.agentId || item.actorType === 'agent') {
    chips.push({
      ...named(slots.agent, ACTOR_PRESENTATION.agent),
      open: options.links.agent,
      ...(agent ? { leading: <AgentAvatar agent={agent} size={CHIP_ICON_SIZE} bare /> } : {}),
    })
  }

  if (options.targetUserName) {
    chips.push(named(options.targetUserName, ACTOR_PRESENTATION.user))
  }

  if (item.actorType !== 'agent') {
    chips.push(named(slots.actor, ACTOR_PRESENTATION[item.actorType] ?? ACTOR_PRESENTATION.user))
  }

  const isSelfMembership = item.actorType === 'user' && auditSubjectMemberId(item) === item.userId
  if (options.memberName && !isSelfMembership) {
    chips.push(named(options.memberName, ACTOR_PRESENTATION.user))
  }

  if (item.entryId && options.showEntry) {
    chips.push(
      options.entryAvailable !== false && options.entryName
        ? {
            ...named(options.entryName, { icon: 'key' }),
            open: options.links.entry,
            ...(entryIcon ? {
              leading: (
                <VaultPresentationIcon
                  vaultId={entryIcon.vaultId}
                  entryId={item.entryId}
                  icon={entryIcon.icon}
                  type={entryIcon.type}
                  size={CHIP_ICON_SIZE}
                  bare
                />
              ),
            } : {}),
          }
        : { icon: 'key', text: t('audit.entryUnavailable', { id: shortenKey(item.entryId) }) },
    )
  }

  if (item.entryId && options.entryAvailable !== false && options.entryLogin) {
    const login = fitted(options.entryLogin.login)
    const loginKey = options.entryLogin.current ? 'audit.entryLoginCurrent' : 'audit.entryLogin'
    chips.push({
      icon: 'alternate_email',
      text: t(loginKey, { login: login.text }),
      ...(login.full ? { full: options.entryLogin.login, fullLabel: t(loginKey, { login: options.entryLogin.login }) } : {}),
    })
  }

  // Only in the global log, where rows span vaults; never a raw id.
  if (options.vaultName && item.vaultId) {
    chips.push({
      ...named(options.vaultName, { icon: 'shield' }),
      open: options.links.vault,
      ...(vaultIcon ? {
        leading: (
          <VaultIconCircle
            vaultId={item.vaultId}
            icon={vaultIcon.icon ?? DEFAULT_VAULT_ICON}
            color={vaultIcon.color ?? DEFAULT_VAULT_COLOR}
            size={CHIP_ICON_SIZE}
            bare
          />
        ),
      } : {}),
    })
  }

  if (metadata.grantType?.toLowerCase() === 'full') {
    chips.push({ icon: 'layers', text: t('audit.chip.full') })
  }

  const method = METHOD_PRESENTATION[metadata.method?.toLowerCase() ?? '']
  if (method) {
    chips.push({ icon: method.icon, text: t(method.labelKey) })
  }

  if (item.eventType.startsWith('apikey.') && metadata.keyName) {
    chips.push(named(metadata.keyName, { icon: 'key_vertical' }))
  }

  const role = metadata.newRoles ?? metadata.role
  if (role) {
    chips.push({ icon: 'manage_accounts', text: role })
  }

  if (item.eventType === 'vault.exported' && metadata.entryCount) {
    chips.push({ icon: 'download', text: t('audit.chip.exportedEntries', { count: Number(metadata.entryCount) }) })
  }

  if (item.eventType === 'audit.export.requested') {
    chips.push({
      icon: 'download',
      text: t(item.metadata.filtersUsed?.toLowerCase() === 'true' ? 'audit.chip.exportFiltered' : 'audit.chip.exportFull'),
    })
  }

  return chips
}

const METHOD_PRESENTATION: Record<string, { icon: string; labelKey: string }> = {
  inject: { icon: 'extension', labelKey: 'audit.method.inject' },
  exec: { icon: 'terminal', labelKey: 'audit.method.exec' },
  hermes: { icon: 'smart_toy', labelKey: 'audit.method.hermes' },
  playwright: { icon: 'language', labelKey: 'audit.method.playwright' },
  call: { icon: 'api', labelKey: 'audit.method.call' },
  get: { icon: 'visibility', labelKey: 'audit.method.get' },
}

interface SentenceSlots {
  /** Who performed the action (human, or the agent for agent-initiated events). */
  actor: string
  /** The agent involved — its own action (grant/credential) or the target (lifecycle). */
  agent: string
  /** Entry label (grant/credential sentences). */
  entry: string
  /** Organization member targeted by a membership event. */
  member: string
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
const MEMBER_TOKEN = String.fromCharCode(0xe004)
const TOKEN_SPLITTER = new RegExp(
  `([${ACTOR_TOKEN}${AGENT_TOKEN}${ENTRY_TOKEN}${OBJECT_TOKEN}${MEMBER_TOKEN}])`,
)

// Vault-wide grants have no Entry; their sentence names the vault instead.
const VAULT_WIDE_SENTENCES = new Set([
  'grant.requested',
  'grant.created',
  'grant.approved',
  'grant.denied',
  'grant.revoked',
  'grant.consumed',
  'grant.expired',
])

/** Access to an MCP server names the Agent first: the server stays, only the access changes. */
const MCP_GRANT_SENTENCE_KEY: Record<string, string> = { 'grant.created': 'mcpGrantCreated', 'grant.revoked': 'mcpGrantRevoked' }

/** Guardianship events name how the change happened; the metadata carries only the kind and person ids. */
function guardianshipSentenceKey(item: AuditLogItem): string | undefined {
  const { metadata } = item
  switch (item.eventType) {
    case 'agent.owner-changed':
      if (metadata.change === 'handed-over') return 'agentOwnerHandedOver'
      if (metadata.change === 'member-removed') return metadata.newOwnerId ? 'agentOwnerAfterMemberRemoved' : 'agentOwnerless'
      return 'agentOwnerReassigned'
    case 'agent.guardian-removed':
      if (metadata.reason === 'resigned') return 'agentGuardianResigned'
      if (metadata.reason === 'member-removed') return 'agentGuardianMemberRemoved'
      return 'agentGuardianRemoved'
    case 'agent.vault-hidden':
      // "true": someone else still shows the Vault, so the Agent keeps seeing it.
      return metadata.visible === 'true' ? 'agentVaultNoLongerShownBy' : 'agentVaultHidden'
    default:
      return undefined
  }
}

function sentenceKey(item: AuditLogItem): string {
  if (item.eventType === 'auth.login-failed' && !item.metadata.targetUserId) return 'loginFailedUnknownTarget'
  // The call may have run: an interrupted call must not read as if nothing happened.
  if (item.eventType === 'mcp.tool-failed' && item.metadata.code === 'interrupted') return 'mcpToolInterrupted'
  if (item.metadata.grantType === 'McpAccess' && item.eventType in MCP_GRANT_SENTENCE_KEY) return MCP_GRANT_SENTENCE_KEY[item.eventType]
  const guardianship = guardianshipSentenceKey(item)
  if (guardianship) return guardianship
  const base = SENTENCE_KEY[item.eventType] ?? 'unknown'
  const vaultWide = !item.entryId && (item.metadata.grantType?.toLowerCase() === 'full' || Boolean(item.vaultId))
  return VAULT_WIDE_SENTENCES.has(item.eventType) && vaultWide ? `${base}Full` : base
}

function buildPrimary(
  sentence: string,
  eventType: string,
  t: TFunction,
  slots: SentenceSlots,
  values: Record<string, string>,
): ReactNode {
  const key = `audit.sentence.${sentence}`
  const template = t(key, {
    ...values,
    actor: ACTOR_TOKEN,
    agent: AGENT_TOKEN,
    entry: ENTRY_TOKEN,
    object: OBJECT_TOKEN,
    member: MEMBER_TOKEN,
    defaultValue: t(auditEventConfig(eventType).labelKey),
  })
  const byToken: Record<string, string> = {
    [ACTOR_TOKEN]: slots.actor,
    [AGENT_TOKEN]: slots.agent,
    [ENTRY_TOKEN]: slots.entry,
    [OBJECT_TOKEN]: slots.object,
    [MEMBER_TOKEN]: slots.member,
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
  'agent.owner-changed': 'agentOwnerChanged',
  'agent.guardian-added': 'agentGuardianAdded',
  'agent.guardian-removed': 'agentGuardianRemoved',
  'agent.vault-shown': 'agentVaultShown',
  'agent.vault-hidden': 'agentVaultHidden',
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
  'org.member-joined': 'orgMemberJoined',
  'org.member-removed': 'orgMemberRemoved',
  'org.member-role-changed': 'orgMemberRoleChanged',
  'audit.export.requested': 'auditExportRequested',
  'agent-submission.submitted': 'agentSubmissionSubmitted',
  'agent-submission.approved': 'agentSubmissionApproved',
  'agent-submission.denied': 'agentSubmissionDenied',
  'agent-submission.used': 'agentSubmissionUsed',
  'agent-submission.rewrapped': 'agentSubmissionRewrapped',
  'agent-submission.rewrap-source-served': 'agentSubmissionRewrapSourceServed',
  'agent-submission.restored': 'agentSubmissionRestored',
  'agent-submission.purged': 'agentSubmissionPurged',
  'mcp.tool-called': 'mcpToolCalled',
  'mcp.tool-failed': 'mcpToolFailed',
  'mcp.tool-denied': 'mcpToolDenied',
  'mcp.connected': 'mcpConnected',
  'mcp.reconnected': 'mcpReconnected',
  'mcp.reconnect-required': 'mcpReconnectRequired',
  'mcp.reconnect-failed': 'mcpReconnectFailed',
  'mcp.token-refreshed': 'mcpTokenRefreshed',
  'mcp.catalog-changed': 'mcpCatalogChanged',
  'mcp.catalog-approved': 'mcpCatalogApproved',
  'mcp.catalog-rejected': 'mcpCatalogRejected',
  'mcp.tool-classification-changed': 'mcpToolClassificationChanged',
  'mcp.settings-changed': 'mcpSettingsChanged',
  'grant.updated': 'grantUpdated',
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
