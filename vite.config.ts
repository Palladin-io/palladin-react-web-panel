/// <reference types="vitest/config" />
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { TanStackRouterVite } from '@tanstack/router-plugin/vite'
import { assertRequiredClientEnv } from './src/shared/lib/required-client-env'
import { connectionOrigins } from './build/csp-origins'
import { firefoxSharedUnlockCsp } from './build/firefox-csp'
import { appLinkAssociationPlugin } from './build/app-link-associations.mjs'
import { mcpClientMetadataPlugin, mcpConnectorConfiguration } from './build/mcp-client-metadata.mjs'

const publicAssetOriginPlaceholder = '__PALLADIN_PUBLIC_ASSET_ORIGIN__'
const connectionOriginsPlaceholder = '__PALLADIN_CONNECTION_ORIGINS__'
const firefoxOriginPlaceholder = '__PALLADIN_FIREFOX_EXTENSION_SCHEME__'
const mcpConnectorPlaceholder = '__PALLADIN_MCP_CONNECTOR_ORIGIN__'

function publicAssetOrigin(value: string | undefined): string {
  const configured = value?.trim()
  if (!configured) return ''
  const url = new URL(configured)
  const localHttp = url.protocol === 'http:'
    && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password) {
    throw new Error('VITE_PUBLIC_ASSET_URL must use HTTPS (or loopback HTTP) and contain no credentials')
  }
  return url.origin
}

function injectDeploymentCsp(origin: string, connections: string, firefox: string, mcpConnector: string): Plugin {
  return {
    name: 'inject-deployment-csp',
    apply: 'build',
    async writeBundle(options) {
      const headersPath = resolve(options.dir ?? 'dist', '_headers')
      const headers = await readFile(headersPath, 'utf8')
      if (![publicAssetOriginPlaceholder, connectionOriginsPlaceholder, firefoxOriginPlaceholder, mcpConnectorPlaceholder].every((placeholder) => headers.includes(placeholder))) {
        throw new Error(`Missing deployment CSP placeholder in ${headersPath}`)
      }
      await writeFile(headersPath, headers.replaceAll(publicAssetOriginPlaceholder, origin)
        .replaceAll(connectionOriginsPlaceholder, connections).replaceAll(firefoxOriginPlaceholder, firefox)
        .replaceAll(mcpConnectorPlaceholder, mcpConnector), 'utf8')
    },
  }
}

export default defineConfig(({ command, isPreview, mode }) => {
  const buildEnv = loadEnv(mode, process.cwd(), '')
  // Only the frame of the connector; the panel's connect-src stays as narrow as before.
  const mcpConnectorOrigin = mcpConnectorConfiguration(buildEnv)?.connectorOrigin ?? ''
  if (command === 'serve' && !isPreview && mode !== 'test') {
    assertRequiredClientEnv(buildEnv)
  }

  return {
    plugins: [
      appLinkAssociationPlugin(buildEnv),
      mcpClientMetadataPlugin(buildEnv),
      TanStackRouterVite(),
      react(),
      tailwindcss(),
      injectDeploymentCsp(publicAssetOrigin(
        buildEnv.VITE_PUBLIC_ASSET_URL,
      ), connectionOrigins(buildEnv.VITE_API_URL, buildEnv.VITE_SIGNALR_HUB_URL, buildEnv.PALLADIN_ALLOW_INSECURE_HTTP_CONNECTIONS === 'true'), firefoxSharedUnlockCsp(buildEnv.VITE_SHARED_UNLOCK_FIREFOX_EXTENSION_ID), mcpConnectorOrigin),
    ],
    define: { 'import.meta.env.VITE_MCP_CONNECTOR_ORIGIN': JSON.stringify(mcpConnectorOrigin) },
    // Pre-bundling would drop the core's `new URL('./…wasm', import.meta.url)` asset reference.
    optimizeDeps: { exclude: ['@palladin/crypto'] },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      env: {
        VITE_API_URL: 'http://localhost:5000',
        VITE_PUBLIC_ASSET_URL: 'https://assets.palladin.io',
        VITE_SIGNALR_HUB_URL: 'http://localhost:5000/hubs/notifications',
      },
    },
  }
})
