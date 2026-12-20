import { afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_CONNECTOR_HELLO } from '../../../../shared/mcp-connector/protocol'
import { McpConnectError, openMcpConnector } from './mcp-connector'

const CONNECTOR = 'https://connect.example.invalid'

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

function connectorFrame() {
  const postMessage = vi.fn()
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ postMessage } as unknown as Window)
  const opening = openMcpConnector(CONNECTOR)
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

  it('without a configured connector, leaves the server to the extension', async () => {
    await expect(openMcpConnector('')).rejects.toEqual(new McpConnectError('blocked'))
    expect(document.querySelector('iframe')).toBeNull()
  })
})
