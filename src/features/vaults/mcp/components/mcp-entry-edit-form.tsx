import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../../shared/components/button'
import { DangerZone } from '../../../../shared/components/danger-zone'
import { ErrorState } from '../../../../shared/components/error-state'
import { FeedbackSlot, FormInput } from '../../../../shared/components/form-field'
import { FormSelect } from '../../../../shared/components/form-select'
import { IconSelect } from '../../../../shared/components/icon-select'
import { READ_CARD_CLASSES, ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { SkeletonBlock } from '../../../../shared/components/skeleton-block'
import type { McpServerConnection } from '../../../../shared/crypto/mcp-create'
import { EntryIcon } from '../../components/entry-icon'
import { EntryIconButton } from '../../components/entry-icon-button'
import { presentationForType } from '../../components/entry-presentation'
import { ENTRY_TYPE_MCP } from '../../types'
import { isMcpHeaderName, mcpInputError, parseMcpInput, type McpInputError } from '../mcp-config-input'
import { McpEntryChangedError, McpGrantPermissionError } from '../mcp-grant-material'
import type { McpEntryHead } from '../mcp-material'
import { useMcpHandover } from '../use-mcp-handover'
import { useMcpKeyEntries } from '../use-mcp-key-entries'
import { useMcpRecipientMessage } from '../use-mcp-recipient-message'
import { useMcpServerConnection, useUpdateMcpServer } from '../use-update-mcp-server'
import { McpChangeDialog } from './mcp-change-dialog'
import type { McpEntryPresentation } from './mcp-details-tab'
import { McpHandoverNotice } from './mcp-handover-notice'

export interface McpEntryEditFormProps {
  /** The current revision. Fields the member touched keep their text when it changes; the others follow it. */
  head: McpEntryHead
  entry: McpEntryPresentation
  description: string
  onDone: () => void
}

export function McpEntryEditForm(props: McpEntryEditFormProps) {
  const { t } = useTranslation()
  const connection = useMcpServerConnection(props.head)
  // The next revision loads behind the form.
  const [saved, setSaved] = useState<McpServerConnection | null>(null)
  if (connection.data && connection.data !== saved) setSaved(connection.data)
  if (saved) return <EditForm {...props} saved={saved} isCurrent={connection.data !== undefined} />
  return connection.isError ? <ErrorState message={t('vault.entry.detail.loadError')} onRetry={() => connection.refetch()} /> : <SkeletonBlock className="h-80" />
}

function EditForm({ head, entry, description: savedDescription, onDone, saved, isCurrent }: McpEntryEditFormProps & {
  saved: McpServerConnection
  isCurrent: boolean
}) {
  const { t } = useTranslation()
  const update = useUpdateMcpServer()
  const recipientMessage = useMcpRecipientMessage()
  const keyEntries = useMcpKeyEntries(head.vaultId)
  // A newer revision is the base of a save only after the member was told about it.
  const [openedHead] = useState(head)
  const [knowsOfChange, setKnowsOfChange] = useState(false)
  const [typedName, setName] = useState<string | null>(null)
  const [typedDescription, setDescription] = useState<string | null>(null)
  const [icon, setIcon] = useState<{ reference: string | null; color: string | null } | null>(null)
  const [typedUrl, setUrl] = useState<string | null>(null)
  const [chosenAuthKind, setAuthKind] = useState<McpServerConnection['authKind'] | null>(null)
  const [typedHeaderName, setHeaderName] = useState<string | null>(null)
  const [chosenKeyEntryId, setKeyEntryId] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<McpInputError | null>(null)
  const [confirmHost, setConfirmHost] = useState<string | null>(null)
  const [extraHeaders, setExtraHeaders] = useState<'keep' | 'remove' | null>(null)
  const { handOver, isPending: isHandingOver, failure } = useMcpHandover(onDone)

  const name = typedName ?? entry.name
  const description = typedDescription ?? savedDescription
  const url = typedUrl ?? saved.url
  const authKind = chosenAuthKind ?? saved.authKind
  const headerName = typedHeaderName ?? saved.headerName ?? ''
  const keyEntryId = chosenKeyEntryId ?? saved.keyEntryId
  const busy = update.isPending || isHandingOver
  const keepsApiKey = saved.authKind === 'header' && authKind === 'header'
  const urlChanged = url.trim() !== saved.url
  const keyChanged = keyEntryId !== saved.keyEntryId
  const headerChanged = keepsApiKey && (urlChanged || keyChanged || headerName.trim() !== saved.headerName)
  // Only a new sign-in needs the service itself; a server with an API key stays connected.
  const needsConnection = authKind !== saved.authKind || (authKind === 'oauth' && urlChanged)
  const hasExtraHeaders = saved.extraHeaderNames.length > 0
  const presentationChanged = name.trim() !== entry.name || description.trim() !== savedDescription || icon !== null
  const isComplete = name.trim() !== '' && (!keepsApiKey || (isMcpHeaderName(headerName.trim()) && keyEntryId !== null))
  const shownIcon = icon ? icon.reference ?? undefined : entry.icon
  const iconColor = icon?.color ?? entry.color ?? presentationForType(ENTRY_TYPE_MCP).iconColor

  const save = (header: { url: string; headerName: string; keyEntryId: string } | undefined, onSaved: () => void) => update.mutate({
    head: knowsOfChange ? head : openedHead, label: name, description, icon: icon ?? undefined, header, extraHeaders: extraHeaders ?? undefined,
  }, {
    onSuccess: onSaved,
    onError: (error) => {
      setConfirmHost(null)
      if (error instanceof McpEntryChangedError) setKnowsOfChange(true)
      toast.error(recipientMessage(error) ?? t(error instanceof McpEntryChangedError ? 'mcp.edit.changedElsewhere'
        : error instanceof McpGrantPermissionError ? 'mcp.edit.accessPermission' : 'vault.entry.detail.saveError'))
    },
  })
  const finish = () => { toast.success(t('vault.entry.detail.saveSuccess')); onDone() }

  function handleSave() {
    if (!headerChanged || !keyEntryId) {
      save(undefined, finish)
      return
    }
    const parsed = parseMcpInput(url)
    const next = parsed.servers[0]
    if (!next || url.trim().startsWith('{')) {
      setUrlError(mcpInputError(url, parsed) ?? 'invalidUrl')
      return
    }
    // The same key or extra headers would reach a host the member has not approved them for; a port is part of the decision.
    const nextHost = new URL(next.url).host
    if ((!keyChanged || hasExtraHeaders) && confirmHost !== nextHost && nextHost !== new URL(saved.url).host) {
      setExtraHeaders(null)
      setConfirmHost(nextHost)
      return
    }
    save({ url: next.url, headerName: headerName.trim(), keyEntryId }, finish)
  }

  const continueInExtension = () => void handOver({ type: 'open', vaultId: head.vaultId, entryId: head.entryId, purpose: 'edit' })
  // What needs no new sign-in is saved first, so the extension continues from it.
  const handleContinue = () => presentationChanged ? save(undefined, continueInExtension) : continueInExtension()

  return (
    <div className={`${READ_CARD_CLASSES} p-4`}>
      <div className="flex flex-col gap-3">
        <div>
          <label htmlFor="mcp-detail-name" className="mb-1 block text-meta font-semibold text-[var(--cv-label-text)]">{t('vault.entries.labelLabel')}</label>
          <div className="flex gap-2">
            <EntryIconButton icon={shownIcon} color={iconColor} type={ENTRY_TYPE_MCP} disabled={busy}
              onChange={(reference) => setIcon((current) => ({ reference: reference ?? null, color: reference ? current?.color ?? null : null }))}
              onColorChange={(color) => setIcon((current) => ({ reference: current ? current.reference : entry.icon ?? null, color }))} />
            <div className="min-w-0 flex-1">
              <FormInput id="mcp-detail-name" label={t('vault.entries.labelLabel')} labelClassName="sr-only" value={name} maxLength={100} disabled={busy}
                onChange={(event) => setName(event.target.value)} />
            </div>
          </div>
        </div>
        <FormInput id="mcp-detail-description" label={t('vault.entries.descriptionLabel')} value={description} maxLength={500}
          placeholder={t('vault.entries.descriptionPlaceholder')} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        <div>
          <FormInput id="mcp-detail-url" label={t('mcp.detail.url')} value={url} monospace disabled={busy} error={urlError !== null}
            onChange={(event) => { setUrl(event.target.value); setUrlError(null) }} />
          <FeedbackSlot visible={urlError !== null} color="red">{urlError ? t(`mcp.create.error.${urlError}`) : null}</FeedbackSlot>
        </div>
        <FormSelect id="mcp-detail-auth" label={t('mcp.detail.auth')} value={authKind} disabled={busy}
          onChange={(event) => setAuthKind(event.target.value as McpServerConnection['authKind'])}>
          <option value="oauth">{t('mcp.auth.oauth')}</option>
          <option value="header">{t('mcp.auth.header')}</option>
        </FormSelect>
        {keepsApiKey ? (
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
            <FormInput id="mcp-detail-header-name" label={t('mcp.create.headerName')} value={headerName} monospace disabled={busy}
              onChange={(event) => setHeaderName(event.target.value)} />
            <IconSelect id="mcp-detail-key" label={t('mcp.create.keyEntry')} value={keyEntryId ?? ''} disabled={busy} onChange={setKeyEntryId}
              options={keyEntries.map((key) => ({ value: key.id, label: key.label, icon: <EntryIcon icon={key.icon} type={key.type} size={22} bare /> }))} />
          </div>
        ) : null}
        {needsConnection && failure ? (
          <McpHandoverNotice failure={failure} command={`palladin mcp reconnect ${head.entryId}`} />
        ) : null}
      </div>
      <div className="mt-4 flex items-center justify-end gap-2 border-t border-[var(--cv-divider)] pt-4">
        <Button variant="subtle" size="sm" onClick={onDone} disabled={busy}>{t('vault.cancel')}</Button>
        {needsConnection ? (
          <Button variant="accent" size="sm" onClick={handleContinue} disabled={busy || !isCurrent || !name.trim()}>{t('mcp.create.continueInExtension')}</Button>
        ) : (
          <Button variant="accent" size="sm" onClick={handleSave} disabled={busy || !isCurrent || !isComplete || !(presentationChanged || headerChanged)}>
            {update.isPending ? t('vault.entry.detail.saving') : t('vault.entry.detail.save')}
          </Button>
        )}
      </div>
      {confirmHost ? (
        <McpChangeDialog title={t('mcp.host.changeTitle', { name: entry.name })}
          current={{ label: t('mcp.host.current'), value: new URL(saved.url).host }} next={{ label: t('mcp.host.new'), value: confirmHost }}
          confirmLabel={update.isPending ? t('vault.entry.detail.saving') : t('vault.entry.detail.save')} isPending={update.isPending}
          confirmDisabled={hasExtraHeaders && !extraHeaders} onConfirm={handleSave} onCancel={() => setConfirmHost(null)}>
          {hasExtraHeaders ? (
            <div className="mt-4">
              <ReadCard>
                <ReadRow label={t('mcp.create.extraHeaders')} actionsAlign="center" actions={(
                  <div className="flex gap-2" role="group" aria-label={t('mcp.create.extraHeaders')}>
                    {(['keep', 'remove'] as const).map((choice) => (
                      <Button key={choice} variant={extraHeaders === choice ? 'subtle' : 'ghost'} size="sm" aria-pressed={extraHeaders === choice}
                        disabled={busy} onClick={() => setExtraHeaders(choice)}>{t(`mcp.host.headers.${choice}`)}</Button>
                    ))}
                  </div>
                )}>
                  <span className="block break-all">{saved.extraHeaderNames.join(', ')}</span>
                </ReadRow>
              </ReadCard>
            </div>
          ) : null}
          {keyChanged ? null : <DangerZone className="mt-4" title={t('mcp.detail.apiKey')} description={t('mcp.host.keyWarning', { host: confirmHost })} />}
        </McpChangeDialog>
      ) : null}
    </div>
  )
}
