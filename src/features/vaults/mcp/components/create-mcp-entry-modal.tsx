import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../../shared/components/button'
import { DialogFooter } from '../../../../shared/components/dialog-footer'
import { FeedbackSlot, FormInput } from '../../../../shared/components/form-field'
import { FormSelect } from '../../../../shared/components/form-select'
import { FormTextarea } from '../../../../shared/components/form-textarea'
import { ModalShell } from '../../../../shared/components/modal-shell'
import { WarningZone } from '../../../../shared/components/warning-zone'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { shellQuote } from '../../../../shared/lib/shell-quote'
import { defaultMcpServerName, mcpInputError, parseMcpInput, type McpInputError, type McpInputServer } from '../mcp-config-input'
import { useMcpHandover } from '../use-mcp-handover'
import { McpHandoverNotice } from './mcp-handover-notice'
import { McpHostIcon } from './mcp-review-rows'
import { mcpConnectorConfigured, openMcpConnector, type McpTransport } from '../connect/mcp-connector'
import { useMcpConnect, type McpConnectStep } from '../connect/use-mcp-connect'

export interface CreateMcpEntryModalProps {
  vault: { id: string; name: string }
  /** The shared type selector; choosing another Entry type returns to the regular form. */
  typeSelect: ReactNode
  onClose: () => void
  onCreated: (entryId: string) => void
  /** The connector of this deployment; without one, only the extension connects a server. */
  connector?: (() => Promise<McpTransport>) | null
}

const BUSY: readonly McpConnectStep['kind'][] = ['detecting', 'waiting', 'testing', 'saving']

/**
 * Reads the address on this device. With a connector the panel connects the server itself; a server the connector
 * cannot reach, and every server without one, continues in the extension.
 */
export function CreateMcpEntryModal({ vault, typeSelect, onClose, onCreated, connector = mcpConnectorConfigured() ? openMcpConnector : null }: CreateMcpEntryModalProps) {
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [serverIndex, setServerIndex] = useState(0)
  const [error, setError] = useState<McpInputError | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)
  const { handOver, isPending, failure } = useMcpHandover(onClose)
  const parsed = parseMcpInput(input)
  const server = parsed.servers[serverIndex] ?? parsed.servers[0]
  const connect = useMcpConnect(connector ? server : undefined, connector ?? undefined)
  const { step } = connect
  // Null until the member types a label; only the default follows the server.
  const [name, setName] = useState<string | null>(null)
  const [keyValue, setKeyValue] = useState('')
  const [keyHeader, setKeyHeader] = useState('')
  const suggestedName = server ? server.name ?? t('mcp.create.defaultName', { name: defaultMcpServerName(server.host) }) : ''
  const handoverShown = isConnecting || step.kind === 'extension'
  const busy = isPending || BUSY.includes(step.kind)
  const connected = step.kind === 'connected' || step.kind === 'saving'
  const signingIn = step.kind === 'signIn' || step.kind === 'waiting'

  function handleContinue() {
    if (!server) { setError(mcpInputError(input, parsed)); return }
    if (!connector) { setIsConnecting(true); return }
    // The pasted scheme stays with the key, so `Basic` is not taken for a bearer token.
    setKeyValue(server.auth?.secret ? server.auth.prefix + server.auth.secret : '')
    setKeyHeader(server.auth?.headerName ?? server.keyHeaderCandidates[0] ?? 'Authorization')
    void connect.detect()
  }
  const handleHandover = () => {
    if (server) void handOver({ type: 'add', server: { url: server.url, name: server.name ?? defaultMcpServerName(server.host) } })
  }
  const back = () => { setIsConnecting(false); connect.reset() }
  async function handleSave() {
    const label = name?.trim() || suggestedName
    const entryId = await connect.save({ vaultId: vault.id, name: label, keyLabel: t('mcp.create.keyEntryName', { name: label }) })
    if (entryId) {
      toast.success(t('vault.entries.createSuccess'))
      onCreated(entryId)
    }
  }
  const primary = handoverShown ? { label: t('mcp.create.continueInExtension'), onClick: handleHandover }
    : step.kind === 'signIn' || step.kind === 'waiting' ? { label: t('mcp.create.signIn'), onClick: connect.signIn }
    : step.kind === 'apiKey' || step.kind === 'testing' ? { label: t('mcp.create.connect'), onClick: () => void connect.testKey({ headerName: keyHeader, value: keyValue }) }
    : step.kind === 'connected' || step.kind === 'saving'
      ? { label: t(step.kind === 'saving' ? 'vault.entries.saving' : 'vault.entries.saveEntry'), onClick: () => void handleSave() }
    : { label: t(connector ? 'mcp.create.connect' : 'mcp.create.continue'), onClick: handleContinue }
  const secondary = handoverShown || ['signIn', 'apiKey', 'connected'].includes(step.kind) ? { label: t('common.back'), onClick: back }
    : step.kind === 'waiting' ? { label: t('vault.cancel'), onClick: connect.cancelSignIn }
    : { label: t('vault.cancel'), onClick: onClose }

  return (
    <ModalShell onClose={busy && step.kind !== 'waiting' ? undefined : onClose} ariaLabel={t('vault.entries.addEntry')} title={t('vault.entries.addEntry')} width={560} footer={(
      <DialogFooter>
        <Button variant="subtle" size="sm" className="flex-1" disabled={busy && step.kind !== 'waiting'} onClick={secondary.onClick}>{secondary.label}</Button>
        <Button variant="accent" size="sm" className="flex-[2]" onClick={primary.onClick}
          disabled={busy || !input.trim() || ((step.kind === 'apiKey') && !keyValue.trim())}>
          {primary.label}
        </Button>
      </DialogFooter>
    )}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <FormInput id="mcp-entry-vault" label={t('vault.vault')} value={vault.name} disabled readOnly />
          {typeSelect}
        </div>
        {handoverShown && server ? <>
          {step.kind === 'extension' ? <WarningZone title={t('mcp.create.needsExtension')}>{null}</WarningZone> : null}
          <ReadCard><ServerRow host={server.host} /><NotTransferredRow server={server} /></ReadCard>
          <McpHandoverNotice failure={failure} command={`palladin mcp add ${shellQuote(server.url)}`} />
        </> : <>
          <div>
            <FormTextarea id="mcp-entry-source" label={t('mcp.create.sourceLabel')} placeholder={t('mcp.create.sourcePlaceholder')} value={input}
              rows={5} monospace hasError={error !== null} readOnly={step.kind !== 'idle'}
              onChange={(event) => { setInput(event.target.value); setServerIndex(0); setError(null) }} />
            <FeedbackSlot visible={error !== null} color="red">{error ? t(`mcp.create.error.${error}`) : null}</FeedbackSlot>
          </div>
          {parsed.servers.length > 1 ? (
            <FormSelect id="mcp-entry-server" label={t('mcp.detail.server')} value={String(serverIndex)} disabled={step.kind !== 'idle'}
              onChange={(event) => setServerIndex(Number(event.target.value))}>
              {parsed.servers.map((item, index) => <option key={item.name} value={String(index)}>{item.name}</option>)}
            </FormSelect>
          ) : null}
          {connected || signingIn ? null : <ServerSlot host={server?.host ?? null} />}
          {server ? <McpConnectFields step={step} server={server} name={name ?? suggestedName} onName={setName} keyValue={keyValue} onKeyValue={setKeyValue}
            keyHeader={keyHeader} onKeyHeader={setKeyHeader} /> : null}
          <FeedbackSlot visible={connect.failure !== null} color="red">{connect.failure ? t(`mcp.create.failure.${connect.failure}`) : null}</FeedbackSlot>
        </>}
      </div>
    </ModalShell>
  )
}

interface McpConnectFieldsProps {
  step: McpConnectStep
  server: McpInputServer
  name: string
  onName: (name: string) => void
  keyValue: string
  onKeyValue: (value: string) => void
  keyHeader: string
  onKeyHeader: (header: string) => void
}

function McpConnectFields({ step, server, name, onName, keyValue, onKeyValue, keyHeader, onKeyHeader }: McpConnectFieldsProps) {
  const { t } = useTranslation()
  if (step.kind === 'signIn' || step.kind === 'waiting') {
    // The sign-in host is shown only when it is not the server's: that is where the member enters their credentials.
    const otherHost = step.issuerHost.toLowerCase() !== server.host.toLowerCase()
    return (
      <ReadCard>
        <ServerRow host={server.host} />
        {otherHost ? <ReadRow label={t('mcp.create.signInProvider')}><span className="block truncate">{step.issuerHost}</span></ReadRow> : null}
      </ReadCard>
    )
  }
  if (step.kind === 'apiKey' || step.kind === 'testing') {
    return <>
      {server.keyHeaderCandidates.length > 1 ? (
        <FormSelect id="mcp-entry-key-header" label={t('mcp.create.keyHeader')} value={keyHeader} onChange={(event) => onKeyHeader(event.target.value)}>
          {server.keyHeaderCandidates.map((header) => <option key={header} value={header}>{header}</option>)}
        </FormSelect>
      ) : null}
      <FormInput id="mcp-entry-key" type="password" autoComplete="off" label={t('mcp.detail.apiKey')} value={keyValue}
        disabled={step.kind === 'testing'} onChange={(event) => onKeyValue(event.target.value)} />
    </>
  }
  if (step.kind === 'connected' || step.kind === 'saving') {
    return <>
      <FormInput id="mcp-entry-name" label={t('vault.entries.labelLabel')} value={name} maxLength={256}
        disabled={step.kind === 'saving'} onChange={(event) => onName(event.target.value)} />
      <ReadCard>
        <ServerRow host={server.host} />
        <ReadRow label={t('mcp.detail.toolsTab')}>{step.toolCount}</ReadRow>
        {step.account ? <ReadRow label={t('mcp.create.account')}><span className="block truncate">{step.account}</span></ReadRow> : null}
      </ReadCard>
    </>
  }
  return null
}

/** Slides in like `FeedbackSlot` once an address is recognised and out the same way; the last host stays while closing. */
function ServerSlot({ host }: { host: string | null }) {
  const [shown, setShown] = useState(host)
  if (host && host !== shown) setShown(host)
  const open = host !== null
  return (
    // The negative margin takes back the column gap while the slot is closed.
    <div data-testid="mcp-server-slot" inert={!open} aria-hidden={!open || undefined}
      className="-mt-3 grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
      style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0 }}>
      <div className="min-h-0 overflow-hidden">
        {shown ? <div className="pt-3"><ReadCard><ServerRow host={shown} /></ReadCard></div> : null}
      </div>
    </div>
  )
}

function ServerRow({ host }: { host: string }) {
  const { t } = useTranslation()
  return (
    <ReadRow label={t('mcp.detail.server')} actionsAlign="center" actions={<span className="-my-2 flex"><SettledHostIcon host={host} /></span>}>
      <span className="block truncate">{host}</span>
    </ReadRow>
  )
}

/** Typing an address passes through many valid hostnames; only a settled one is looked up. */
function SettledHostIcon({ host }: { host: string }) {
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(host), 300)
    return () => window.clearTimeout(timer)
  }, [host])
  return <McpHostIcon host={settled === host ? host : ''} size={40} />
}

/** Only the address and the name cross over, so the member learns which headers to enter again. */
function NotTransferredRow({ server }: { server: McpInputServer }) {
  const { t } = useTranslation()
  const names = [
    ...server.auth ? [server.auth.headerName] : [],
    ...server.extraHeaders.map(({ name }) => name),
    ...server.droppedHeaders.filter(({ reason }) => reason === 'placeholder').map(({ name }) => name),
  ]
  return names.length > 0
    ? <ReadRow label={t('mcp.handover.headersNotSent')}><span className="break-all font-mono">{names.join(', ')}</span></ReadRow> : null
}
