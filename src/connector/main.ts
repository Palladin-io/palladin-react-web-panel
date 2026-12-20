import { init } from '@palladin/crypto'
import { initMcpTunnel } from '@palladin/crypto/mcp-tunnel'
import { acceptPanel } from './connector-frame'
import { McpConnectorService } from './connector-service'
import { PanelTickets } from './panel-tickets'
import { tunnelFetch } from './upstream/tunnel-fetch'

declare const __MCP_CONNECTOR_PANEL_ORIGIN__: string
declare const __MCP_CLIENT_METADATA_URL__: string
declare const __MCP_CLIENT_NAME__: string
declare const __MCP_TUNNEL_URL__: string

const tickets = new PanelTickets()
// With a tunnel every upstream request goes through it; the CSP then allows no other address.
const upstream: typeof fetch = __MCP_TUNNEL_URL__
  ? tunnelFetch(__MCP_TUNNEL_URL__, host => tickets.request(host))
  : (input, request) => fetch(input, request)

// Listening starts at once; requests wait for the core, which the address checks need.
acceptPanel(window, __MCP_CONNECTOR_PANEL_ORIGIN__, Promise.all([init(), __MCP_TUNNEL_URL__ ? initMcpTunnel() : undefined]).then(() => new McpConnectorService({
  fetch: upstream,
  panelOrigin: __MCP_CONNECTOR_PANEL_ORIGIN__,
  clientMetadataUrl: __MCP_CLIENT_METADATA_URL__,
  clientName: __MCP_CLIENT_NAME__,
  now: () => Date.now(),
  randomId: () => crypto.randomUUID(),
})), tickets)
