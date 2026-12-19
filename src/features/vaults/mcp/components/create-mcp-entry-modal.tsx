import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../shared/components/button'
import { DialogFooter } from '../../../../shared/components/dialog-footer'
import { FeedbackSlot, FormInput } from '../../../../shared/components/form-field'
import { FormSelect } from '../../../../shared/components/form-select'
import { FormTextarea } from '../../../../shared/components/form-textarea'
import { ModalShell } from '../../../../shared/components/modal-shell'
import { ReadCard, ReadRow } from '../../../../shared/components/read-rows'
import { shellQuote } from '../../../../shared/lib/shell-quote'
import { defaultMcpServerName, mcpInputError, parseMcpInput, type McpInputError, type McpInputServer } from '../mcp-config-input'
import { useMcpHandover } from '../use-mcp-handover'
import { McpHandoverNotice } from './mcp-handover-notice'
import { McpHostIcon } from './mcp-review-rows'

export interface CreateMcpEntryModalProps {
  vault: { id: string; name: string }
  /** The shared type selector; choosing another Entry type returns to the regular form. */
  typeSelect: ReactNode
  onClose: () => void
}

/**
 * Reads the address on this device and continues in the extension: the panel's CSP does not let it contact
 * an arbitrary MCP server.
 */
export function CreateMcpEntryModal({ vault, typeSelect, onClose }: CreateMcpEntryModalProps) {
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [serverIndex, setServerIndex] = useState(0)
  const [error, setError] = useState<McpInputError | null>(null)
  const [isConnecting, setIsConnecting] = useState(false)
  const { handOver, isPending, failure } = useMcpHandover(onClose)
  const parsed = parseMcpInput(input)
  const server = parsed.servers[serverIndex] ?? parsed.servers[0]

  function handleContinue() {
    if (server) setIsConnecting(true)
    else setError(mcpInputError(input, parsed))
  }
  const handleHandover = () => {
    if (server) void handOver({ type: 'add', server: { url: server.url, name: server.name ?? defaultMcpServerName(server.host) } })
  }

  return (
    <ModalShell onClose={isPending ? undefined : onClose} ariaLabel={t('vault.entries.addEntry')} title={t('vault.entries.addEntry')} width={560} footer={(
      <DialogFooter>
        <Button variant="subtle" size="sm" className="flex-1" disabled={isPending} onClick={isConnecting ? () => setIsConnecting(false) : onClose}>
          {t(isConnecting ? 'common.back' : 'vault.cancel')}
        </Button>
        <Button variant="accent" size="sm" className="flex-[2]" disabled={isPending || !input.trim()} onClick={isConnecting ? handleHandover : handleContinue}>
          {t(isConnecting ? 'mcp.create.continueInExtension' : 'mcp.create.continue')}
        </Button>
      </DialogFooter>
    )}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <FormInput id="mcp-entry-vault" label={t('vault.vault')} value={vault.name} disabled readOnly />
          {typeSelect}
        </div>
        {isConnecting && server ? <>
          <ReadCard><ServerRow host={server.host} /><NotTransferredRow server={server} /></ReadCard>
          <McpHandoverNotice failure={failure} command={`palladin mcp add ${shellQuote(server.url)}`} />
        </> : <>
          <div>
            <FormTextarea id="mcp-entry-source" label={t('mcp.create.sourceLabel')} placeholder={t('mcp.create.sourcePlaceholder')} value={input}
              rows={5} monospace hasError={error !== null} onChange={(event) => { setInput(event.target.value); setServerIndex(0); setError(null) }} />
            <FeedbackSlot visible={error !== null} color="red">{error ? t(`mcp.create.error.${error}`) : null}</FeedbackSlot>
          </div>
          {parsed.servers.length > 1 ? (
            <FormSelect id="mcp-entry-server" label={t('mcp.detail.server')} value={String(serverIndex)} onChange={(event) => setServerIndex(Number(event.target.value))}>
              {parsed.servers.map((item, index) => <option key={item.name} value={String(index)}>{item.name}</option>)}
            </FormSelect>
          ) : null}
          <ServerSlot host={server?.host ?? null} />
        </>}
      </div>
    </ModalShell>
  )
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
