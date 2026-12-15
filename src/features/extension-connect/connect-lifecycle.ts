import type { SecretKeyHandle } from '@palladin/crypto'
import {
  EXTENSION_CONNECT_PROTOCOL,
  isExtensionConnectMessage,
  type ExtensionConnectEnvelope,
  type ExtensionConnectPanelAuthority,
} from '../../shared/crypto/extension-connect'
import type { IssueExtensionConnectGrantInput } from './api'

export const EXTENSION_CONNECT_WAKE = 'palladin.extension-connect.wake.v1'
const MAX_GRANTS_PER_UNLOCK = 3
const WAKE_INTERVAL_MS = 2000

export interface ExtensionConnectPort {
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(listener: (message: unknown) => void): void; removeListener(listener: (message: unknown) => void): void }
  onDisconnect: { addListener(listener: () => void): void; removeListener(listener: () => void): void }
}

export interface ExtensionConnectRuntime {
  connect(extensionId: string, options: { name: string }): ExtensionConnectPort
  readonly lastError?: unknown
}

/** The panel's own unlocked session; null while signed out or locked. */
export interface ExtensionConnectSession {
  accountId: string
  organizationId: string
  masterKey: SecretKeyHandle
}

export class ExtensionConnectIssueRejected extends Error {
  constructor() {
    super('Extension connect is unavailable for this account')
    this.name = 'ExtensionConnectIssueRejected'
  }
}

interface LifecycleOptions {
  window: Window
  document: Document
  /** Build configuration, never a value from a message. */
  extensionId: string
  apiOrigin: string
  runtime(): ExtensionConnectRuntime | undefined
  session(): ExtensionConnectSession | null
  subscribe(listener: () => void): () => void
  issue(input: IssueExtensionConnectGrantInput, signal: AbortSignal): Promise<unknown>
  seal(authority: ExtensionConnectPanelAuthority, request: unknown, issued: unknown, masterKey: SecretKeyHandle): Promise<ExtensionConnectEnvelope>
  onConnected(): void
}

type Attempt = { close(): void }

/**
 * Offers the configured extension a route while the panel is unlocked and answers its `request`
 * without user interaction (palladin-protocol `contracts/extension-connect/v1`). Material is sent
 * only after a `request` on a Port this document opened to the configured ID.
 */
export function startExtensionConnectLifecycle(options: LifecycleOptions): () => void {
  const { window: owner, document, extensionId, apiOrigin } = options
  const webOrigin = owner.location.origin
  let stopped = false
  let hiddenDocument = false
  let unlocked: ExtensionConnectSession | null = null
  let finished = false
  let grants = 0
  let failures = 0
  let lastWake = 0
  let attempt: Attempt | null = null
  let retry: ReturnType<typeof setTimeout> | null = null

  const clearRetry = () => { if (retry !== null) clearTimeout(retry); retry = null }
  const closeAttempt = () => { const current = attempt; attempt = null; current?.close() }
  const activeDocument = () => !stopped && !hiddenDocument && owner === owner.top && owner.location.origin === webOrigin
    && !(document as Document & { prerendering?: boolean }).prerendering
  const sameUnlock = (session: ExtensionConnectSession | null, other: ExtensionConnectSession | null) =>
    !!session && !!other && session.masterKey === other.masterKey && session.accountId === other.accountId
    && session.organizationId === other.organizationId

  const scheduleReconnect = () => {
    if (finished || !unlocked || !activeDocument() || retry !== null) return
    retry = setTimeout(() => { retry = null; connect() }, Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)))
  }

  const connect = () => {
    if (finished || attempt || !unlocked || !activeDocument() || grants >= MAX_GRANTS_PER_UNLOCK) return
    const runtime = options.runtime()
    if (!runtime) return
    const session = unlocked
    const current = (): boolean => activeDocument() && sameUnlock(session, unlocked) && sameUnlock(session, options.session())
    const abort = new AbortController()
    let port: ExtensionConnectPort | null = null
    let stage: 'hello' | 'answering' | 'offered' = 'hello'
    let outstandingNonce: string | null = null

    const end = (outcome: 'done' | 'lost') => {
      if (attempt !== self) return
      attempt = null
      self.close()
      if (outcome === 'done') { finished = true; clearRetry() } else scheduleReconnect()
    }
    const onMessage = (raw: unknown) => {
      if (!current()) { end('lost'); return }
      const type = typeof raw === 'object' && raw !== null ? (raw as { type?: unknown }).type : undefined
      if (stage === 'hello' && type === 'unavailable' && isExtensionConnectMessage('unavailable', raw)) { end('done'); return }
      if (stage === 'offered' && type === 'ack' && isExtensionConnectMessage('ack', raw)
        && (raw as { connectNonce: string }).connectNonce === outstandingNonce) {
        end('done')
        options.onConnected()
        return
      }
      if (stage !== 'hello' || type !== 'request' || !isExtensionConnectMessage('request', raw)) { end('lost'); return }
      if (grants >= MAX_GRANTS_PER_UNLOCK) { end('done'); return }
      stage = 'answering'
      grants++
      void answer(raw as { connectNonce: string; recipientPublicKey: string })
    }
    const answer = async (request: { connectNonce: string; recipientPublicKey: string }) => {
      try {
        const authority: ExtensionConnectPanelAuthority = {
          apiOrigin, webOrigin, extensionId, accountId: session.accountId, organizationId: session.organizationId,
        }
        const issued = await options.issue({ apiOrigin, webOrigin, extensionId,
          connectNonce: request.connectNonce, recipientPublicKey: request.recipientPublicKey }, abort.signal)
        if (abort.signal.aborted) return
        if (!current()) { end('lost'); return }
        const envelope = await options.seal(authority, request, issued, session.masterKey)
        if (abort.signal.aborted) return
        if (!current() || !port) { end('lost'); return }
        outstandingNonce = request.connectNonce
        stage = 'offered'
        port.postMessage({ type: 'offer', envelope })
      } catch (error) {
        if (abort.signal.aborted) return
        end(error instanceof ExtensionConnectIssueRejected ? 'done' : 'lost')
      }
    }
    const onDisconnect = () => { void runtime.lastError; end('lost') }

    const self: Attempt = {
      close() {
        abort.abort()
        const opened = port
        port = null
        opened?.onMessage.removeListener(onMessage)
        opened?.onDisconnect.removeListener(onDisconnect)
        try { opened?.disconnect() } catch { /* The browser already removed this Port. */ }
      },
    }
    attempt = self
    try {
      port = runtime.connect(extensionId, { name: EXTENSION_CONNECT_PROTOCOL })
      port.onMessage.addListener(onMessage)
      port.onDisconnect.addListener(onDisconnect)
      port.postMessage({ type: 'hello', protocol: EXTENSION_CONNECT_PROTOCOL, apiOrigin, accountId: session.accountId })
    } catch {
      end('lost')
    }
  }

  const connectNow = () => { clearRetry(); failures = 0; connect() }
  const sessionChanged = () => {
    const next = options.session()
    if (sameUnlock(next, unlocked)) return
    closeAttempt()
    clearRetry()
    unlocked = next
    finished = false
    grants = 0
    failures = 0
    connect()
  }
  const pagehide = () => { hiddenDocument = true; clearRetry(); closeAttempt() }
  const pageshow = () => { hiddenDocument = false; connectNow() }
  const visibility = () => { if (document.visibilityState === 'visible') connectNow() }
  const wake = (event: MessageEvent) => {
    const data: unknown = event.data
    if (event.source !== owner || event.origin !== webOrigin || typeof data !== 'object' || data === null
      || Object.getPrototypeOf(data) !== Object.prototype || Object.keys(data).length !== 1
      || (data as { type?: unknown }).type !== EXTENSION_CONNECT_WAKE) return
    const now = Date.now()
    if (now - lastWake < WAKE_INTERVAL_MS) return
    lastWake = now
    connectNow()
  }

  const unsubscribe = options.subscribe(sessionChanged)
  owner.addEventListener('pagehide', pagehide)
  owner.addEventListener('pageshow', pageshow)
  owner.addEventListener('message', wake)
  document.addEventListener('visibilitychange', visibility)
  document.addEventListener('prerenderingchange', visibility)
  sessionChanged()

  return () => {
    if (stopped) return
    stopped = true
    unsubscribe()
    clearRetry()
    closeAttempt()
    owner.removeEventListener('pagehide', pagehide)
    owner.removeEventListener('pageshow', pageshow)
    owner.removeEventListener('message', wake)
    document.removeEventListener('visibilitychange', visibility)
    document.removeEventListener('prerenderingchange', visibility)
  }
}
