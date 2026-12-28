import { afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_CONNECTOR_HELLO } from '../../../../shared/mcp-connector/protocol'
import { McpConnectError, openMcpConnector } from './mcp-connector'

const CONNECTOR = 'https://connect.example.invalid'

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

function connectorFrame(issueTicket = vi.fn(async (host: string) => ({ ticket: `ticket-for-${host}`, nonce: 'n' }))) {
  const postMessage = vi.fn()
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ postMessage } as unknown as Window)
  const opening = openMcpConnector(CONNECTOR, document, issueTicket)
  const frame = document.querySelector('iframe')!
  frame.dispatchEvent(new Event('load'))
  const [message, origin, [port]] = postMessage.mock.calls[0] as [unknown, string, MessagePort[]]
  return { opening, frame, message, origin, port: port! }
}

describe('the connector frame in the panel', () => {
  it('is hidden, sandboxed and gets its port only at its exact origin', () => {
    const { frame, message, origin } = connectorFrame()
    expect(frame.src).toBe(`${CONNECTOR}/`)
    expect(frame.hidden).toBe(true)
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin')
    expect([message, origin]).toEqual([MCP_CONNECTOR_HELLO, CONNECTOR])
  })

  it('waits for the ready message, then matches each answer to its request', async () => {
    const { opening, port } = connectorFrame()
    port.onmessage = ({ data }) => port.postMessage(data.op === 'detect'
      ? { id: data.id, ok: true, result: { kind: 'apiKey' } } : { id: data.id, ok: false, failure: 'blocked' })
    port.postMessage({ id: 0, ok: true, result: null })
    const transport = await opening
    await expect(transport.call('detect', { url: 'https://mcp.example.com/mcp' })).resolves.toEqual({ kind: 'apiKey' })
    await expect(transport.call('listTools', { url: 'https://mcp.example.com/mcp', headers: {} })).rejects.toEqual(new McpConnectError('blocked'))
    transport.close()
    expect(document.querySelector('iframe')).toBeNull()
    await expect(transport.call('detect', { url: 'https://mcp.example.com/mcp' })).rejects.toEqual(new McpConnectError('cancelled'))
  })

  it('answers tunnel ticket requests only for hosts of an operation the panel started', async () => {
    const issueTicket = vi.fn(async (host: string) => ({ ticket: `ticket-for-${host}`, nonce: 'n' }))
    const { opening, port } = connectorFrame(issueTicket)
    const answers: unknown[] = []
    const ask = (id: number, host: string) => port.postMessage({ kind: 'tunnel-ticket', id, host })
    let finish: () => void = () => undefined
    port.onmessage = ({ data }) => {
      if (data.kind === 'tunnel-ticket') { answers.push(data); return }
      if (data.op === 'detect') {
        ask(2, 'mcp.example.com')
        ask(3, 'auth.example.com')
        finish = () => port.postMessage({ id: data.id, ok: true, result: { kind: 'apiKey' } })
      }
    }
    ask(1, 'mcp.example.com')
    port.postMessage({ id: 0, ok: true, result: null })
    const transport = await opening
    const detecting = transport.call('detect', { url: 'https://mcp.example.com/mcp' })
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    finish()
    await detecting
    ask(4, 'mcp.example.com')
    await vi.waitFor(() => expect(answers).toHaveLength(4))

    expect(answers).toEqual(expect.arrayContaining([
      { kind: 'tunnel-ticket', id: 1, refused: true },
      { kind: 'tunnel-ticket', id: 2, ticket: 'ticket-for-mcp.example.com', nonce: 'n' },
      { kind: 'tunnel-ticket', id: 3, ticket: 'ticket-for-auth.example.com', nonce: 'n' },
      { kind: 'tunnel-ticket', id: 4, refused: true },
    ]))
    expect(issueTicket).toHaveBeenCalledTimes(2)
    transport.close()
  })

  it('without a configured connector, leaves the server to the extension', async () => {
    await expect(openMcpConnector('')).rejects.toEqual(new McpConnectError('blocked'))
    expect(document.querySelector('iframe')).toBeNull()
  })
})
