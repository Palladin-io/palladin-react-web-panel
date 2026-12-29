import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { McpToolPagesError, readMcpToolPages } from '../../../../shared/crypto/mcp-tool-pages'
import type { McpSubmissionPayload } from '../../../../shared/crypto/mcp-create'
import type { McpConnectorFailure, McpSignedIn } from '../../../../shared/mcp-connector/protocol'
import { useMemberSyncStore } from '../../sync/member-sync-store'
import { entriesQueryKey } from '../../use-entries'
import { vaultQueryKey } from '../../use-vault'
import { VAULTS_QUERY_KEY } from '../../use-vaults'
import type { McpInputServer } from '../mcp-config-input'
import { McpConnectError, openMcpConnector, type McpTransport } from './mcp-connector'
import { openMcpSignInWindow, type McpSignInWindow } from './mcp-sign-in-window'
import { McpSaveOutcomeUnknownError, saveConnectedMcpServer } from './save-connected-mcp-server'

type Catalog = McpSubmissionPayload['content']['catalog']

export type McpConnectStep =
  | { kind: 'idle' }
  | { kind: 'detecting' }
  | { kind: 'signIn'; issuerHost: string }
  | { kind: 'waiting'; issuerHost: string }
  | { kind: 'apiKey' }
  | { kind: 'testing' }
  | { kind: 'connected'; toolCount: number; account: string | null }
  | { kind: 'saving'; toolCount: number; account: string | null }
  /** The server answers only the extension; the handover stays. */
  | { kind: 'extension' }

export type McpConnectFailure = Exclude<McpConnectorFailure, 'blocked' | 'cancelled'> | 'popup-blocked' | 'save-failed'

/** The key, its header and the tokens stay outside React state; only what the dialog shows is kept there. */
interface Held {
  /** The server the key or sign-in was tested with; nothing is saved for another. */
  serverUrl: string | null
  transport: McpTransport | null
  window: McpSignInWindow | null
  /** The connector's sign-in, waiting or finished; its tokens stay in the connector until the save takes them. */
  flowId: string | null
  signedIn: Omit<McpSignedIn, 'tools'> | null
  key: { headerName: string; prefix: string; value: string } | null
  catalog: Catalog | null
}

const EMPTY: Held = { serverUrl: null, transport: null, window: null, flowId: null, signedIn: null, key: null, catalog: null }

/**
 * Connects a server from the browser through the connector: discovery, sign-in or key, then `tools/list`.
 * Whatever the connector cannot reach turns into the handover to the extension.
 */
export function useMcpConnect(server: McpInputServer | undefined, transportFactory: () => Promise<McpTransport> = openMcpConnector) {
  const queryClient = useQueryClient()
  const [step, setStep] = useState<McpConnectStep>({ kind: 'idle' })
  const [failure, setFailure] = useState<McpConnectFailure | null>(null)
  const held = useRef<Held>(EMPTY)
  const issuerHost = useRef<string | null>(null)
  const attempts = useRef(0)
  /** Revocations in flight: the connector frame stays until they have finished. */
  const endings = useRef(new Set<Promise<unknown>>())

  const endSignIn = useCallback((connector: McpTransport | null, flowId: string | null) => {
    if (!connector || !flowId) return
    const ending = connector.call('discardSignIn', { flowId }).catch(() => undefined)
    endings.current.add(ending)
    void ending.finally(() => endings.current.delete(ending))
  }, [])

  const discard = useCallback(() => {
    attempts.current += 1
    const { transport, window, flowId } = held.current
    window?.close()
    endSignIn(transport, flowId)
    if (transport) void Promise.allSettled([...endings.current]).then(() => transport.close())
    held.current = EMPTY
  }, [endSignIn])
  // Closing the dialog ends an unsaved sign-in at the provider. The address can change only before connecting.
  useEffect(() => discard, [discard])

  const fail = (error: unknown, back: McpConnectStep) => {
    const code = error instanceof McpConnectError ? error.failure : error instanceof McpToolPagesError ? (error.tooLarge ? 'too-large' : 'failed') : 'failed'
    if (code === 'blocked') { setStep({ kind: 'extension' }); setFailure(null); return }
    setStep(back)
    setFailure(code === 'cancelled' ? null : code)
  }

  const transport = async () => held.current.transport ??= await transportFactory()

  async function detect() {
    if (!server) return
    setFailure(null)
    setStep({ kind: 'detecting' })
    try {
      const detection = await (await transport()).call('detect', { url: server.url })
      issuerHost.current = detection.kind === 'oauth' ? detection.issuerHost : null
      setStep(detection.kind === 'oauth' ? { kind: 'signIn', issuerHost: detection.issuerHost } : { kind: 'apiKey' })
    } catch (error) {
      fail(error, { kind: 'idle' })
    }
  }

  /** Must run in the click itself: the browser opens a window only then. */
  function signIn() {
    if (!server || step.kind !== 'signIn') return
    const back = step
    const window = openMcpSignInWindow()
    if (!window) { setFailure('popup-blocked'); return }
    held.current.window?.close()
    held.current.window = window
    setFailure(null)
    setStep({ kind: 'waiting', issuerHost: step.issuerHost })
    const attempt = ++attempts.current
    // A cancelled or replaced sign-in ends at the provider and changes nothing on the screen.
    const current = () => attempts.current === attempt
    let flowId: string | null = null
    void (async () => {
      const connector = await transport()
      const headers = Object.fromEntries(server.extraHeaders.map(({ name, value }) => [name, value]))
      const begun = await connector.call('beginSignIn', { url: server.url, headers })
      flowId = begun.flowId
      if (!current()) throw new McpConnectError('cancelled')
      held.current.flowId = flowId
      window.show(begun)
      const callbackUrl = await window.answer
      window.close()
      const { tools, ...signedIn } = await connector.call('completeSignIn', { flowId, callbackUrl })
      const catalog = readMcpToolPages(tools)
      if (!current()) throw new McpConnectError('cancelled')
      held.current = { ...held.current, window: null, signedIn, catalog, serverUrl: server.url }
      setStep({ kind: 'connected', toolCount: catalog.tools.length, account: signedIn.accountLabel })
    })().catch((error: unknown) => {
      if (flowId) {
        endSignIn(held.current.transport, flowId)
        if (held.current.flowId === flowId) held.current.flowId = null
      }
      if (held.current.window === window) { window.close(); held.current.window = null }
      if (current()) fail(error, back)
    })
  }

  function cancelSignIn() {
    if (step.kind !== 'waiting') return
    attempts.current += 1
    const { transport: connector, flowId, window } = held.current
    window?.close()
    endSignIn(connector, flowId)
    held.current = { ...held.current, window: null, flowId: null }
    setStep({ kind: 'signIn', issuerHost: step.issuerHost })
  }

  async function testKey(input: { headerName: string; value: string }) {
    if (!server) return
    const value = input.value.trim()
    const scheme = /^(Bearer|Basic) /i.exec(value)?.[0]
    const key = { headerName: input.headerName, prefix: scheme ? '' : input.headerName.toLowerCase() === 'authorization' ? 'Bearer ' : '', value }
    setFailure(null)
    setStep({ kind: 'testing' })
    try {
      const extra = server.extraHeaders.filter(({ name }) => name.toLowerCase() !== key.headerName.toLowerCase())
      const headers = { ...Object.fromEntries(extra.map(({ name, value: header }) => [name, header])), [key.headerName]: key.prefix + key.value }
      const catalog = readMcpToolPages(await (await transport()).call('listTools', { url: server.url, headers }))
      held.current = { ...held.current, key, catalog, serverUrl: server.url }
      setStep({ kind: 'connected', toolCount: catalog.tools.length, account: null })
    } catch (error) {
      fail(error, { kind: 'apiKey' })
    }
  }

  /** The new Entry's id, or null when nothing was saved. */
  async function save(input: { vaultId: string; name: string; keyLabel: string }): Promise<string | null> {
    const { transport: connector, flowId, signedIn, key, catalog, serverUrl } = held.current
    if (!server || step.kind !== 'connected' || !catalog || !connector || serverUrl !== server.url) return null
    setFailure(null)
    setStep({ ...step, kind: 'saving' })
    const release = () => {
      held.current.flowId = null
      if (flowId) void connector.call('releaseSignIn', { flowId }).catch(() => undefined)
    }
    try {
      const connection = signedIn && flowId
        ? { kind: 'oauth' as const, signedIn, tokenState: await connector.call('takeTokenState', { flowId }) }
        : { kind: 'apiKey' as const, ...key!, keyLabel: input.keyLabel }
      const entryId = await saveConnectedMcpServer({ vaultId: input.vaultId, name: input.name, server, catalog, connection })
      release()
      for (const queryKey of [entriesQueryKey(input.vaultId), vaultQueryKey(input.vaultId), VAULTS_QUERY_KEY, ['mcp']]) void queryClient.invalidateQueries({ queryKey })
      useMemberSyncStore.getState().retry()
      discard()
      return entryId
    } catch (error) {
      setFailure('save-failed')
      if (!signedIn) { setStep(step); return null }
      // A refused save ends the sign-in at the provider; one that may have been stored keeps its tokens. Either way only
      // a new sign-in can save the server again.
      if (error instanceof McpSaveOutcomeUnknownError) release()
      else { held.current.flowId = null; endSignIn(connector, flowId) }
      held.current = { ...held.current, signedIn: null, catalog: null }
      setStep(issuerHost.current ? { kind: 'signIn', issuerHost: issuerHost.current } : { kind: 'idle' })
      return null
    }
  }

  function reset() {
    discard()
    setStep({ kind: 'idle' })
    setFailure(null)
  }

  return { step, failure, detect, signIn, cancelSignIn, testKey, save, reset }
}
