import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../../shared/components/button'
import { ReadCard, ReadRow, ReadValueRow } from '../../../../shared/components/read-rows'
import { ToggleSwitch } from '../../../../shared/components/toggle-switch'
import { PERMISSION_VAULT_MANAGE } from '../../../../shared/lib/permissions'
import { shortenKey } from '../../../../shared/lib/shorten-key'
import { canManageMcpAccess } from '../mcp-grant-material'
import { useAuthStore } from '../../../auth'
import { formatGrantDate, formatRelativeTime } from '../../../grants/components/grant-format'
import { EntryIdentityCard } from '../../components/entry-read-view'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import { ENTRY_TYPE_MCP } from '../../types'
import { useMcpHandover } from '../use-mcp-handover'
import { useMcpServerSettings } from '../use-mcp-policy'
import type { McpServerDetail } from '../use-mcp-server'
import { Isolated } from '../../../../shared/components/isolated'
import { withoutBidiControls } from '../../../../shared/lib/isolated-text'
import { McpAddressRow } from './mcp-review-rows'
import { McpHandoverNotice } from './mcp-handover-notice'

const SETTINGS = [
  { setting: 'agentsCanReconnect', label: 'mcp.detail.agentsCanReconnect' },
  { setting: 'autoApproveToolChanges', label: 'mcp.detail.autoApproveToolChanges' },
] as const

/** Presentation of the MCP Entry from the in-memory member index. */
export interface McpEntryPresentation {
  name: string
  vaultName: string
  host: string
  icon?: string
  color?: string
}

export interface McpDetailsTabProps {
  server: McpServerDetail
  entry: McpEntryPresentation
  /** The edit form above takes the place of the identity card. */
  isEditing: boolean
  onEdit: () => void
}

export function McpDetailsTab({ server, entry, isEditing, onEdit }: McpDetailsTabProps) {
  const { t } = useTranslation()
  const { vaultId, entryId } = server.head
  const canChangeSettings = useAuthStore((state) => canManageMcpAccess(state.permissions))
  const settings = useMcpServerSettings(server)
  const canEdit = useAuthStore((state) => (state.permissions & PERMISSION_VAULT_MANAGE) !== 0)
  const canReconnect = canEdit && server.connectionState !== 'connected'
  const { handOver, isPending, failure } = useMcpHandover()
  const reconnect = () => void handOver({ type: 'open', vaultId, entryId, purpose: 'reconnect' })
  return (
    <div className="flex flex-col gap-3.5">
      {isEditing ? null : <EntryIdentityCard label={withoutBidiControls(entry.name)} vaultName={entry.vaultName} entryType={ENTRY_TYPE_MCP} icon={entry.icon} color={entry.color}>
        {canEdit ? <Button variant="subtle" size="sm" icon="edit" disabled={server.olderThanSeen} onClick={onEdit}>{t('vault.entry.detail.edit')}</Button> : null}
        {canReconnect ? (
          <Button variant="accent" size="sm" icon="refresh" disabled={isPending || server.olderThanSeen} onClick={reconnect}>{t('mcp.detail.reconnect')}</Button>
        ) : null}
      </EntryIdentityCard>}
      {failure && !isEditing ? <McpHandoverNotice failure={failure} command={`palladin mcp reconnect ${entryId}`} /> : null}
      <ReadCard>
        {server.description ? <ReadRow label={t('vault.entries.descriptionLabel')}><Isolated text={server.description} /></ReadRow> : null}
        <ReadValueRow label={t('mcp.detail.host')} value={entry.host} multiline />
        <McpAddressRow label={t('mcp.detail.url')} value={server.address} />
        {server.signInHost ? <McpAddressRow label={t('mcp.review.signInHost')} value={server.signInHost} /> : null}
        <ReadRow label={t('mcp.detail.auth')}>{t(`mcp.auth.${server.authKind}`)}</ReadRow>
        {server.scopes.length > 0 ? <McpAddressRow label={t('mcp.create.grantedScopes')} value={server.scopes.join(', ')} /> : null}
        {server.apiKeyEntryId ? (
          <ReadRow label={t('mcp.detail.apiKey')}><LinkedEntry vaultId={vaultId} entryId={server.apiKeyEntryId} /></ReadRow>
        ) : null}
        {server.headerPrefix?.trim() ? <McpAddressRow label={t('mcp.detail.headerPrefix')} value={server.headerPrefix.trim()} /> : null}
        {server.extraHeaderNames.length > 0 ? <McpAddressRow label={t('mcp.create.extraHeaders')} value={server.extraHeaderNames.join(', ')} /> : null}
        <ReadRow label={t('mcp.detail.status')}>
          <span className={server.connectionState === 'reconnectRequired' ? 'text-[var(--cv-primary)]' : undefined}>
            {t(`mcp.status.${server.connectionState}`)}
          </span>
        </ReadRow>
        <ReadRow label={t('mcp.detail.lastRefresh')}>
          {server.lastRefreshedAt
            ? <time dateTime={server.lastRefreshedAt} title={formatGrantDate(server.lastRefreshedAt)}>{formatRelativeTime(server.lastRefreshedAt, t)}</time>
            : '—'}
        </ReadRow>
        {server.autoRefresh === false ? <ReadRow label={t('mcp.detail.refresh')}>{t('mcp.detail.noAutoRefresh')}</ReadRow> : null}
        <ReadRow label={t('mcp.detail.toolsTab')}>{server.tools ? t('mcp.detail.toolCount', { count: server.tools.length }) : '—'}</ReadRow>
        {server.signInEntryId ? (
          <ReadRow label={t('mcp.detail.signInCredential')}><LinkedEntry vaultId={vaultId} entryId={server.signInEntryId} /></ReadRow>
        ) : null}
        {SETTINGS.map(({ setting, label }) => (
          <ReadRow key={setting} label={t(label)} actionsAlign="center" actions={(
            <ToggleSwitch checked={server[setting]} label={t(label)} disabled={!canChangeSettings || settings.isPending || server.olderThanSeen}
              onChange={(enabled) => settings.mutate({ setting, enabled }, { onError: () => toast.error(t('mcp.detail.settingFailed')) })} />
          )}>
            {t(server[setting] ? 'mcp.detail.on' : 'mcp.detail.off')}
          </ReadRow>
        ))}
      </ReadCard>
    </div>
  )
}

function LinkedEntry({ vaultId, entryId }: { vaultId: string; entryId: string }) {
  const record = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId))
  const name = record && !record.corrupt ? record.payload?.memberLabel : undefined
  if (!name || record?.state !== 'active') return <>{name ?? shortenKey(entryId)}</>
  return (
    <Link to="/vaults/$vaultId/entries/$entryId" params={{ vaultId, entryId }} search={{ from: 'entries' }}
      className="font-medium text-[var(--cv-t1)] underline-offset-2 transition-colors hover:text-[var(--cv-primary)] hover:underline">
      {name}
    </Link>
  )
}
