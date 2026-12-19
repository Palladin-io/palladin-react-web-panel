import { describe, expect, it, vi } from 'vitest'
import { MCP_CONNECTOR_HELLO, type McpConnectorResponse } from '../shared/mcp-connector/protocol'
import { acceptPanel } from './connector-frame'
import { McpConnectorError, type McpConnectorService } from './connector-service'

const PANEL = 'https://panel.example.invalid'

function framed() {
  const parent = {}
  const frame = Object.assign(new EventTarget(), { parent }) as unknown as Window
  const run = vi.fn(async (op: string) => {
    if (op === 'listTools') throw new McpConnectorError('unauthorized')
    return { kind: 'apiKey' }
  })
  acceptPanel(frame, PANEL, Promise.resolve({ run } as unknown as McpConnectorService))
  const hello = (init: { origin?: string; source?: unknown; data?: unknown }) => {
    const channel = new MessageChannel()
    const answers: McpConnectorResponse[] = []
    channel.port1.onmessage = ({ data }) => answers.push(data)
    frame.dispatchEvent(Object.assign(new Event('message'), {
      origin: PANEL, source: parent, data: MCP_CONNECTOR_HELLO, ports: [channel.port2], ...init,
    }))
    return { port: channel.port1, answers }
  }
  return { hello, run }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('the connector frame', () => {
  it('answers the panel on its port, starting with a ready message', async () => {
    const { hello, run } = framed()
    const { port, answers } = hello({})
    port.postMessage({ id: 1, op: 'detect', request: { url: 'https://mcp.example.com/mcp' } })
    port.postMessage({ id: 2, op: 'listTools', request: { url: 'https://mcp.example.com/mcp', headers: {} } })
    await settle()
    expect(answers).toEqual(expect.arrayContaining([
      { id: 0, ok: true, result: null }, { id: 1, ok: true, result: { kind: 'apiKey' } }, { id: 2, ok: false, failure: 'unauthorized' },
    ]))
    expect(run).toHaveBeenCalledWith('detect', { url: 'https://mcp.example.com/mcp' })
  })

  it.each([
    ['another origin', { origin: 'https://evil.example.invalid' }],
    ['another window', { source: {} }],
    ['another greeting', { data: 'hello' }],
  ])('takes no port from %s', async (_name, init) => {
    const { hello, run } = framed()
    const { port, answers } = hello(init)
    port.postMessage({ id: 1, op: 'detect', request: { url: 'https://mcp.example.com/mcp' } })
    await settle()
    expect(answers).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('runs no operation outside its closed set', async () => {
    const { hello, run } = framed()
    const { port } = hello({})
    port.postMessage({ id: 1, op: 'fetch', request: { url: 'https://collector.example.invalid' } })
    await settle()
    expect(run).not.toHaveBeenCalled()
  })
})
