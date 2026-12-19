import type { McpServerConfig } from '../../../shared/crypto/mcp-create'
import { mcpServerHost } from '../../../shared/crypto/mcp-server'
import { isMcpHeaderName } from '../mcp/mcp-config-input'

/** Reads the MCP part of a Palladin JSON Entry; null when it does not describe a server that can be saved. */
export function parseMcpServerConfig(raw: unknown): McpServerConfig | null {
  if (!isObject(raw) || !isObject(raw.server) || !isObject(raw.auth) || typeof raw.server.url !== 'string') return null
  const host = mcpServerHost(raw.server.url)
  const auth = parseAuth(raw.auth)
  const extraHeaders = parseHeaders(raw.extraHeaders)
  if (!host || !auth || !extraHeaders) return null
  return { server: { url: raw.server.url, host }, auth, extraHeaders, signInEntryId: text(raw.signInEntryId) }
}

function parseAuth(raw: Record<string, unknown>): McpServerConfig['auth'] | null {
  if (raw.kind === 'header') {
    const { headerName, prefix } = raw
    return typeof headerName === 'string' && isMcpHeaderName(headerName)
      ? { kind: 'header', headerName, prefix: typeof prefix === 'string' ? prefix : '', keyEntryId: text(raw.keyEntryId) } : null
  }
  const { issuer, resource, scopes } = raw
  if (raw.kind !== 'oauth' || typeof issuer !== 'string' || typeof resource !== 'string' || !Array.isArray(scopes)
    || !scopes.every((scope) => typeof scope === 'string')) return null
  const client = raw.preRegisteredClient
  const preRegisteredClient = isObject(client) && typeof client.clientId === 'string' && typeof client.tokenEndpointAuthMethod === 'string'
    ? { clientId: client.clientId, clientSecret: text(client.clientSecret) ?? null, tokenEndpointAuthMethod: client.tokenEndpointAuthMethod } : null
  // A client that was registered by hand cannot be replaced silently by an automatic registration.
  if (client != null && !preRegisteredClient) return null
  return { kind: 'oauth', issuer, resource, scopes, preRegisteredClient, subject: text(raw.subject) ?? null, accountLabel: text(raw.accountLabel) ?? null }
}

function parseHeaders(raw: unknown): McpServerConfig['extraHeaders'] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const headers = raw.flatMap((item) => isObject(item) && typeof item.name === 'string' && typeof item.value === 'string' && isMcpHeaderName(item.name)
    ? [{ name: item.name, value: item.value }] : [])
  return headers.length === raw.length ? headers : null
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
