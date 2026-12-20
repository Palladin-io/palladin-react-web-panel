import { init } from '@palladin/crypto'
import { acceptPanel } from './connector-frame'
import { McpConnectorService } from './connector-service'

declare const __MCP_CONNECTOR_PANEL_ORIGIN__: string
declare const __MCP_CLIENT_METADATA_URL__: string
declare const __MCP_CLIENT_NAME__: string

// Listening starts at once; requests wait for the core, which the address checks need.
acceptPanel(window, __MCP_CONNECTOR_PANEL_ORIGIN__, init().then(() => new McpConnectorService({
  fetch: (input, request) => fetch(input, request),
  panelOrigin: __MCP_CONNECTOR_PANEL_ORIGIN__,
  clientMetadataUrl: __MCP_CLIENT_METADATA_URL__,
  clientName: __MCP_CLIENT_NAME__,
  now: () => Date.now(),
  randomId: () => crypto.randomUUID(),
})))
