import { afterEach, describe, expect, it, vi } from 'vitest'
import { handOverMcpServer } from './mcp-extension-handover'

type Message = Record<string, unknown>
const sent: Message[] = []
let stop = () => {}

/** Plays the extension's content script. */
function extension(answer: (message: Message) => string | null) {
  const listen = (event: MessageEvent<Message>) => {
    if (event.data?.type === 'response') return
    sent.push(event.data)
    const status = answer(event.data)
    if (status) reply({ channel: event.data.channel, type: 'response', requestId: event.data.requestId, status })
  }
  window.addEventListener('message', listen)
  // jsdom delivers postMessage without source and origin.
  vi.spyOn(window, 'postMessage').mockImplementation((data: unknown) => {
    queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: window.location.origin })))
  })
  stop = () => window.removeEventListener('message', listen)
}
const reply = (data: Message, init: Partial<MessageEventInit> = {}) =>
  window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: window.location.origin, ...init }))

const ADD = { type: 'add', server: { url: 'https://mcp.example.com/mcp', name: 'Analytics' } } as const

afterEach(() => {
  stop()
  sent.length = 0
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('MCP handover to the extension', () => {
  it('sends only the address and the name, after the extension says it is ready', async () => {
    extension(({ type }) => type === 'status' ? 'ready' : 'accepted')
    expect(await handOverMcpServer({ type: 'add', server: { ...ADD.server, secret: 'synthetic' } as never })).toBe('accepted')
    const requestId = expect.any(String)
    expect(sent).toEqual([
      { channel: 'palladin.mcp.handover.v1', requestId, type: 'status' },
      { channel: 'palladin.mcp.handover.v1', requestId, type: 'add', server: ADD.server },
    ])
  })

  it('names a saved server only by its IDs', async () => {
    extension(({ type }) => type === 'status' ? 'ready' : 'accepted')
    await handOverMcpServer({ type: 'open', vaultId: 'v1', entryId: 'e1', purpose: 'reconnect' })
    expect(sent[1]).toMatchObject({ type: 'open', vaultId: 'v1', entryId: 'e1', purpose: 'reconnect' })
  })

  it.each(['locked', 'unavailable'])('sends nothing about the server to an extension that is %s', async (status) => {
    extension(() => status)
    expect(await handOverMcpServer(ADD)).toBe(status)
    expect(sent).toHaveLength(1)
  })

  it('tells a missing extension from one that did not confirm', async () => {
    vi.useFakeTimers()
    extension(() => null)
    const missing = handOverMcpServer(ADD)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await missing).toBe('notInstalled')
    stop()
    extension(({ type }) => type === 'status' ? 'ready' : null)
    const silent = handOverMcpServer(ADD)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await silent).toBe('unknown')
  })

  it('ignores answers of another origin, window, request or meaning', async () => {
    vi.useFakeTimers()
    extension((message) => {
      const answer = { channel: message.channel, type: 'response', requestId: message.requestId, status: 'ready' }
      reply(answer, { origin: 'https://evil.example.com' })
      reply(answer, { source: null })
      reply({ ...answer, requestId: 'another' })
      reply({ ...answer, status: 'accepted' })
      return null
    })
    const result = handOverMcpServer(ADD)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await result).toBe('notInstalled')
  })
})
