/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { mcpConnectorConfiguration, mcpConnectorHeaders } from './build/mcp-client-metadata.mjs'

/** The MCP connector: a page of its own, built only for a deployment that names its origin. */
export default defineConfig(({ mode }) => {
  const configuration = mcpConnectorConfiguration(loadEnv(mode, process.cwd(), ''))
  if (!configuration) throw new Error('PALLADIN_MCP_CONNECTOR_ORIGIN and the MCP client metadata settings are required for the connector')
  const headers: Plugin = {
    name: 'mcp-connector-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: mcpConnectorHeaders(configuration) })
    },
  }
  return {
    root: 'connector',
    publicDir: false,
    plugins: [headers],
    define: {
      __MCP_CONNECTOR_PANEL_ORIGIN__: JSON.stringify(configuration.panelOrigin),
      __MCP_CLIENT_METADATA_URL__: JSON.stringify(configuration.clientMetadataUrl),
      __MCP_CLIENT_NAME__: JSON.stringify(configuration.clientName),
      __MCP_TUNNEL_URL__: JSON.stringify(configuration.tunnelUrl ?? ''),
    },
    optimizeDeps: { exclude: ['@palladin/crypto', '@palladin/crypto/mcp-tunnel'] },
    build: { outDir: '../dist-connector', emptyOutDir: true },
  }
})
