import {
  MCP_CONNECTOR_HELLO, type McpConnectorFailure, type McpConnectorOperation, type McpConnectorOperations, type McpConnectorRequest,
  type McpConnectorResponse,
} from '../../../../shared/mcp-connector/protocol'

/** Built for this deployment; empty without a connector, and then only the extension connects a server. */
const CONNECTOR_ORIGIN: string = import.meta.env.VITE_MCP_CONNECTOR_ORIGIN ?? ''
const HANDSHAKE_TIMEOUT_MS = 15_000
const READY_ID = 0

export class McpConnectError extends Error {
  readonly failure: McpConnectorFailure
  constructor(failure: McpConnectorFailure) {
    super(failure)
    this.failure = failure
  }
}

/**
 * Where the panel's MCP operations run. Today the connector page; a blind tunnel will plug in behind the connector,
 * so the panel stays the same.
 */
export interface McpTransport {
  call<K extends McpConnectorOperation>(op: K, request: McpConnectorOperations[K]['request']): Promise<McpConnectorOperations[K]['result']>
  close(): void
}

export function mcpConnectorConfigured(): boolean {
  return CONNECTOR_ORIGIN !== ''
}

/** A hidden frame of the connector and a port only that frame received; its answers need no further origin check. */
export function openMcpConnector(origin = CONNECTOR_ORIGIN, host: Document = document): Promise<McpTransport> {
  if (!origin) return Promise.reject(new McpConnectError('blocked'))
  const frame = host.createElement('iframe')
  frame.src = `${origin}/`
  frame.hidden = true
  frame.referrerPolicy = 'no-referrer'
  // Its own origin is needed for its requests; nothing else: no popups, forms or navigation of the panel.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  const channel = new MessageChannel()
  const waiting = new Map<number, { resolve(result: unknown): void; reject(error: unknown): void }>()
  let lastId = 0
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    channel.port1.close()
    frame.remove()
    for (const { reject } of waiting.values()) reject(new McpConnectError('cancelled'))
    waiting.clear()
  }
  let ready: () => void = () => undefined
  channel.port1.onmessage = ({ data }: MessageEvent<McpConnectorResponse>) => {
    if (data?.id === READY_ID) { ready(); return }
    const call = waiting.get(data?.id)
    if (!call) return
    waiting.delete(data.id)
    if (data.ok) call.resolve(data.result)
    else call.reject(new McpConnectError(data.failure))
  }
  const transport: McpTransport = {
    call: (op, request) => new Promise((resolve, reject) => {
      if (closed) { reject(new McpConnectError('cancelled')); return }
      const id = ++lastId
      waiting.set(id, { resolve: resolve as (result: unknown) => void, reject })
      channel.port1.postMessage({ id, op, request } satisfies McpConnectorRequest)
    }),
    close,
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { close(); reject(new McpConnectError('blocked')) }, HANDSHAKE_TIMEOUT_MS)
    ready = () => { clearTimeout(timer); resolve(transport) }
    frame.addEventListener('load', () => {
      // The exact origin: a frame navigated anywhere else never receives the port.
      frame.contentWindow?.postMessage(MCP_CONNECTOR_HELLO, origin, [channel.port2])
    }, { once: true })
    host.body.append(frame)
  })
}
