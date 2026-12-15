import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SecretKeyHandle } from '@palladin/crypto'
import {
  EXTENSION_CONNECT_WAKE,
  ExtensionConnectIssueRejected,
  startExtensionConnectLifecycle,
  type ExtensionConnectRuntime,
  type ExtensionConnectSession,
} from './connect-lifecycle'

const vectors = JSON.parse(readFileSync(resolve(process.cwd(), 'src/shared/crypto/fixtures/extension-connect-v1/vectors.json'), 'utf8'))
const { request, ack, unavailable } = vectors.positive.messages
const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop'
const WEB_ORIGIN = 'https://app.example.test'
const API_ORIGIN = 'https://api.example.test'

function event<T extends unknown[]>() {
  const callbacks = new Set<(...args: T) => void>()
  return {
    addListener: (cb: (...args: T) => void) => { callbacks.add(cb) },
    removeListener: (cb: (...args: T) => void) => { callbacks.delete(cb) },
    emit: (...args: T) => { for (const cb of [...callbacks]) cb(...args) },
  }
}

function fixture() {
  const owner = new EventTarget() as unknown as Window
  Object.assign(owner, { location: { origin: WEB_ORIGIN }, top: owner })
  const document = new EventTarget() as Document
  Object.assign(document, { visibilityState: 'visible' })
  const ports: { onMessage: ReturnType<typeof event<[unknown]>>; onDisconnect: ReturnType<typeof event<[]>>; postMessage: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = []
  const runtime: ExtensionConnectRuntime = {
    connect: vi.fn(() => {
      const port = { onMessage: event<[unknown]>(), onDisconnect: event<[]>(), postMessage: vi.fn(), disconnect: vi.fn() }
      ports.push(port)
      return port
    }),
  }
  const listeners = new Set<() => void>()
  let session: ExtensionConnectSession | null = null
  const setSession = (next: ExtensionConnectSession | null) => { session = next; for (const listener of [...listeners]) listener() }
  const unlocked = (accountId = '11111111-1111-4111-8111-111111111111'): ExtensionConnectSession =>
    ({ accountId, organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', masterKey: {} as SecretKeyHandle })
  const envelope = { sealed: true }
  const options = {
    window: owner, document, extensionId: EXTENSION_ID, apiOrigin: API_ORIGIN,
    runtime: vi.fn((): ExtensionConnectRuntime | undefined => runtime),
    session: () => session,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    issue: vi.fn(async (): Promise<unknown> => ({ issued: true })),
    seal: vi.fn(async () => envelope as never),
    onConnected: vi.fn(),
  }
  const port = (index = ports.length - 1) => ports[index]
  const offers = () => ports.flatMap((p) => p.postMessage.mock.calls.map(([message]) => message as { type: string }))
    .filter((message) => message.type === 'offer')
  return { owner, document, runtime, ports, port, options, setSession, unlocked, offers, envelope }
}

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('extension connect lifecycle', () => {
  it('stays silent while locked and opens a route to the configured extension on unlock', () => {
    const f = fixture()
    const stop = startExtensionConnectLifecycle(f.options)
    expect(f.runtime.connect).not.toHaveBeenCalled()

    f.setSession(f.unlocked())
    expect(f.runtime.connect).toHaveBeenCalledWith(EXTENSION_ID, { name: 'palladin.extension-connect.v1' })
    expect(f.port().postMessage).toHaveBeenCalledWith({
      type: 'hello', protocol: 'palladin.extension-connect.v1', apiOrigin: API_ORIGIN, accountId: '11111111-1111-4111-8111-111111111111',
    })
    expect(f.port().postMessage).toHaveBeenCalledTimes(1)
    expect(f.options.issue).not.toHaveBeenCalled()
    stop()
  })

  it('answers a request with its own authority, offers once and toasts only after the matching ack', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(request)
    await settle()

    expect(f.options.issue).toHaveBeenCalledWith({
      apiOrigin: API_ORIGIN, webOrigin: WEB_ORIGIN, extensionId: EXTENSION_ID,
      connectNonce: request.connectNonce, recipientPublicKey: request.recipientPublicKey,
    }, expect.any(AbortSignal))
    expect(f.options.seal).toHaveBeenCalledWith({
      apiOrigin: API_ORIGIN, webOrigin: WEB_ORIGIN, extensionId: EXTENSION_ID,
      accountId: '11111111-1111-4111-8111-111111111111', organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }, request, { issued: true }, f.options.session()!.masterKey)
    expect(f.offers()).toEqual([{ type: 'offer', envelope: f.envelope }])
    expect(f.options.onConnected).not.toHaveBeenCalled()

    f.port().onMessage.emit(ack)
    expect(f.options.onConnected).toHaveBeenCalledTimes(1)
    expect(f.port().disconnect).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    f.document.dispatchEvent(new Event('visibilitychange'))
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)
    stop()
  })

  it.each([
    ['an unknown field', { ...request, accountId: 'x' }],
    ['a short nonce', { ...request, connectNonce: 'QUFB' }],
    ['a truncated key', { ...request, recipientPublicKey: request.recipientPublicKey.slice(0, 100) }],
    ['an offer instead of a request', { type: 'offer', envelope: {} }],
    ['a non-object', 'request'],
  ])('sends nothing for %s and closes the route', async (_, message) => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(message)
    await settle()
    expect(f.options.issue).not.toHaveBeenCalled()
    expect(f.offers()).toEqual([])
    expect(f.port().disconnect).toHaveBeenCalled()
    stop()
  })

  it('ignores an ack before an offer and an ack for another nonce', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(ack)
    expect(f.options.onConnected).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1000)
    f.port().onMessage.emit(request)
    await settle()
    f.port().onMessage.emit({ type: 'ack', connectNonce: 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI' })
    expect(f.options.onConnected).not.toHaveBeenCalled()
    expect(f.port().disconnect).toHaveBeenCalled()
    stop()
  })

  it('stops after unavailable until the next unlock', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(unavailable)
    expect(f.port().disconnect).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    f.owner.dispatchEvent(new Event('pageshow'))
    f.owner.dispatchEvent(new MessageEvent('message', { source: f.owner, origin: WEB_ORIGIN, data: { type: EXTENSION_CONNECT_WAKE } }))
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)

    f.setSession(null)
    f.setSession(f.unlocked())
    expect(f.runtime.connect).toHaveBeenCalledTimes(2)
    stop()
  })

  it('reconnects after a lost route with a doubling delay capped at 30 seconds', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    const delays = [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]
    for (const [index, delay] of delays.entries()) {
      f.port().onDisconnect.emit()
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(f.runtime.connect).toHaveBeenCalledTimes(index + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(f.runtime.connect).toHaveBeenCalledTimes(index + 2)
    }
    stop()
  })

  it('abandons the attempt when the panel locks during issuance and sends no offer', async () => {
    const f = fixture()
    let resolveIssue!: (value: unknown) => void
    f.options.issue.mockImplementation(() => new Promise((resolve) => { resolveIssue = resolve }))
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    const first = f.port()
    first.onMessage.emit(request)
    await settle()

    f.setSession(null)
    expect(first.disconnect).toHaveBeenCalled()
    expect((f.options.issue.mock.calls[0] as unknown as [unknown, AbortSignal])[1].aborted).toBe(true)
    resolveIssue({ issued: true })
    await settle()
    expect(f.options.seal).not.toHaveBeenCalled()
    expect(f.offers()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)
    stop()
  })

  it('abandons an attempt when another account unlocks before the offer', async () => {
    const f = fixture()
    let resolveSeal!: (value: never) => void
    f.options.seal.mockImplementation(() => new Promise((resolve) => { resolveSeal = resolve }))
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    const first = f.port()
    first.onMessage.emit(request)
    await settle()
    f.setSession(f.unlocked('22222222-2222-4222-8222-222222222222'))
    resolveSeal({} as never)
    await settle()
    expect(first.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'offer' }))
    expect(first.disconnect).toHaveBeenCalled()
    stop()
  })

  it('creates at most three grants per unlock', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    for (let attempt = 0; attempt < 4; attempt++) {
      f.port().onMessage.emit(request)
      await settle()
      f.port().onDisconnect.emit()
      await vi.advanceTimersByTimeAsync(30_000)
    }
    expect(f.options.issue).toHaveBeenCalledTimes(3)
    expect(f.runtime.connect).toHaveBeenCalledTimes(3)

    f.setSession(f.unlocked())
    f.port().onMessage.emit(request)
    await settle()
    expect(f.options.issue).toHaveBeenCalledTimes(4)
    stop()
  })

  it('treats an Identity rejection as final for this unlock and shows nothing', async () => {
    const f = fixture()
    f.options.issue.mockRejectedValue(new ExtensionConnectIssueRejected())
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(request)
    await settle()
    expect(f.port().disconnect).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)
    expect(f.options.onConnected).not.toHaveBeenCalled()
    stop()
  })

  it('retries a transient issuance or seal failure on a new route', async () => {
    const f = fixture()
    f.options.seal.mockRejectedValueOnce(new Error('authentication'))
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onMessage.emit(request)
    await settle()
    expect(f.offers()).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.runtime.connect).toHaveBeenCalledTimes(2)
    stop()
  })

  it('accepts only an exact same-window wake hint, at most once per two seconds', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.port().onDisconnect.emit()
    const wake = (init: MessageEventInit) => f.owner.dispatchEvent(new MessageEvent('message', init))

    wake({ source: f.owner, origin: 'https://evil.example.test', data: { type: EXTENSION_CONNECT_WAKE } })
    wake({ source: null, origin: WEB_ORIGIN, data: { type: EXTENSION_CONNECT_WAKE } })
    wake({ source: f.owner, origin: WEB_ORIGIN, data: { type: EXTENSION_CONNECT_WAKE, extensionId: 'x' } })
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)

    wake({ source: f.owner, origin: WEB_ORIGIN, data: { type: EXTENSION_CONNECT_WAKE } })
    expect(f.runtime.connect).toHaveBeenCalledTimes(2)
    f.port().onDisconnect.emit()
    wake({ source: f.owner, origin: WEB_ORIGIN, data: { type: EXTENSION_CONNECT_WAKE } })
    expect(f.runtime.connect).toHaveBeenCalledTimes(2)
    stop()
  })

  it('closes the route on pagehide and on stop, and is silent without the extension API', async () => {
    const f = fixture()
    f.setSession(f.unlocked())
    const stop = startExtensionConnectLifecycle(f.options)
    f.owner.dispatchEvent(new Event('pagehide'))
    expect(f.port().disconnect).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(f.runtime.connect).toHaveBeenCalledTimes(1)
    f.owner.dispatchEvent(new Event('pageshow'))
    expect(f.runtime.connect).toHaveBeenCalledTimes(2)
    stop()
    expect(f.port().disconnect).toHaveBeenCalled()

    const missing = fixture()
    missing.options.runtime.mockReturnValue(undefined)
    missing.setSession(missing.unlocked())
    expect(() => startExtensionConnectLifecycle(missing.options)()).not.toThrow()
  })
})
