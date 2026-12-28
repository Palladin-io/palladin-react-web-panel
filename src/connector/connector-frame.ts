/** Accepts the panel's port. Nothing else may give this frame work: not another origin, not another window. */
import { MCP_CONNECTOR_HELLO, type McpConnectorOperation, type McpConnectorRequest, type McpConnectorResponse } from '../shared/mcp-connector/protocol'
import { McpConnectorError, type McpConnectorService } from './connector-service'
import type { PanelTickets } from './panel-tickets'

const OPERATIONS: readonly McpConnectorOperation[] = ['detect', 'beginSignIn', 'completeSignIn', 'takeTokenState', 'discardSignIn', 'releaseSignIn', 'listTools']

export function acceptPanel(frame: Window, panelOrigin: string, service: Promise<McpConnectorService>, tickets?: PanelTickets): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== panelOrigin || event.source !== frame.parent || frame.parent === frame
      || event.data !== MCP_CONNECTOR_HELLO || event.ports.length !== 1) return
    const port = event.ports[0]!
    tickets?.attach(port)
    port.onmessage = ({ data }: MessageEvent) => {
      if (tickets?.handle(data) || !isRequest(data)) return
      void service.then(ready => ready.run(data.op, data.request)).then(
        (result): McpConnectorResponse => ({ id: data.id, ok: true, result }),
        (error: unknown): McpConnectorResponse => ({ id: data.id, ok: false, failure: error instanceof McpConnectorError ? error.failure : 'failed' }),
      ).then(response => port.postMessage(response))
    }
    // Only once the core is ready: the panel sends nothing before this.
    void service.then(() => port.postMessage({ id: 0, ok: true, result: null } satisfies McpConnectorResponse))
  }
  frame.addEventListener('message', onMessage)
  return () => frame.removeEventListener('message', onMessage)
}

function isRequest(value: unknown): value is McpConnectorRequest {
  const request = value as Partial<McpConnectorRequest> | null
  return typeof request?.id === 'number' && OPERATIONS.includes(request.op as McpConnectorOperation)
    && typeof request.request === 'object' && request.request !== null
}
