import { mcpServerHost } from '../../../shared/crypto/mcp-server'

export interface McpHeader { name: string; value: string }

/** One remote server of a pasted configuration. A null secret stands for a `${…}` placeholder. */
export interface McpInputServer {
  name: string | null
  url: string
  host: string
  auth: { kind: 'header'; headerName: string; prefix: string; secret: string | null } | null
  extraHeaders: McpHeader[]
  /** Several headers that usually carry a key; the member has to choose one. */
  keyHeaderCandidates: string[]
  droppedHeaders: { name: string; reason: 'placeholder' | 'forbidden' }[]
}

export interface McpInput {
  servers: McpInputServer[]
  rejected: { name: string | null; reason: 'stdio' | 'placeholder' | 'invalid-url' | 'not-a-configuration' }[]
}

const KEY_HEADERS = new Set(['x-api-key', 'api-key', 'x-auth-token', 'x-access-token', 'private-token', 'x-goog-api-key'])
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
// Set by the transport itself, never by a pasted configuration.
const TRANSPORT_HEADER = /^(host|accept|cookie|connection|transfer-encoding|origin|content-.*|mcp-.*)$/i
const PLACEHOLDER = /\$\{[^}]*\}/

/** Reads a URL or an `mcpServers` / `servers` configuration on this device; nothing of it is sent or logged. */
export function parseMcpInput(raw: string): McpInput {
  const text = raw.trim()
  if (!text.startsWith('{')) return collect([[null, { url: text }]])
  try {
    const configuration: unknown = JSON.parse(text)
    const servers = isRecord(configuration) ? configuration.mcpServers ?? configuration.servers : undefined
    if (isRecord(servers)) return collect(Object.entries(servers))
  } catch { /* reported below, without the parser's message: it quotes the pasted text */ }
  return { servers: [], rejected: [{ name: null, reason: 'not-a-configuration' }] }
}

function collect(entries: [string | null, unknown][]): McpInput {
  const result: McpInput = { servers: [], rejected: [] }
  for (const [name, value] of entries) {
    const server = readServer(name, isRecord(value) ? value : {})
    if (typeof server === 'string') result.rejected.push({ name, reason: server })
    else result.servers.push(server)
  }
  return result
}

function readServer(name: string | null, value: Record<string, unknown>): McpInputServer | McpInput['rejected'][number]['reason'] {
  const url = value.url ?? value.serverUrl
  if (typeof url !== 'string') return typeof value.command === 'string' || value.type === 'stdio' ? 'stdio' : 'invalid-url'
  if (PLACEHOLDER.test(url)) return 'placeholder'
  const host = mcpServerHost(url)
  if (!host) return 'invalid-url'
  const headers = isRecord(value.headers)
    ? Object.entries(value.headers).flatMap(([header, text]) => typeof text === 'string' ? [{ name: header, value: text.trim() }] : []) : []
  const known = headers.filter((header) => KEY_HEADERS.has(header.name.toLowerCase()))
  const key = headers.find((header) => header.name.toLowerCase() === 'authorization') ?? (known.length === 1 ? known[0] : undefined)
  const server: McpInputServer = {
    name, url, host, auth: key ? keyOf(key) : null, extraHeaders: [], keyHeaderCandidates: key ? [] : known.map((header) => header.name), droppedHeaders: [],
  }
  for (const header of headers) {
    if (header === key) continue
    if (!isMcpHeaderName(header.name)) server.droppedHeaders.push({ name: header.name, reason: 'forbidden' })
    else if (PLACEHOLDER.test(header.value)) server.droppedHeaders.push({ name: header.name, reason: 'placeholder' })
    else server.extraHeaders.push(header)
  }
  return server
}

/** `Bearer abc` is sent as a prefix plus the value of the Key Entry. */
function keyOf({ name, value }: McpHeader): NonNullable<McpInputServer['auth']> {
  const scheme = name.toLowerCase() === 'authorization' ? /^(Bearer|Basic) +/i.exec(value) : null
  const secret = scheme ? value.slice(scheme[0].length) : value
  return { kind: 'header', headerName: name, prefix: scheme ? `${scheme[1]} ` : '', secret: secret && !PLACEHOLDER.test(secret) ? secret : null }
}

export type McpInputError = 'empty' | 'invalidUrl' | 'insecureUrl' | 'localUrl' | 'placeholder' | 'invalidJson' | 'noRemoteServer'

/** Why nothing can be added, as one message for the member. */
export function mcpInputError(raw: string, { servers, rejected }: McpInput): McpInputError | null {
  if (servers.length > 0) return null
  const text = raw.trim()
  if (!text) return 'empty'
  const reasons = rejected.map(({ reason }) => reason)
  if (reasons.includes('not-a-configuration')) return 'invalidJson'
  if (reasons.length === 0 || reasons.every((reason) => reason === 'stdio')) return 'noRemoteServer'
  if (reasons.includes('placeholder')) return 'placeholder'
  return text.startsWith('{') ? 'invalidUrl' : urlError(text)
}

/** Words for an address the core refused; it never accepts one. */
export function urlError(text: string): 'invalidUrl' | 'insecureUrl' | 'localUrl' {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return 'invalidUrl'
  }
  if (url.protocol === 'http:') return 'insecureUrl'
  const host = url.hostname.replace(/\.$/, '')
  const isLocal = /^(\d+\.){3}\d+$/.test(host) || host.startsWith('[') || /(^|\.)(localhost|local|internal)$/.test(host)
  return url.protocol === 'https:' && isLocal ? 'localUrl' : 'invalidUrl'
}

/** A name to start from when the configuration has none. */
export function defaultMcpServerName(host: string): string {
  const labels = host.split('.').filter((label) => label !== 'mcp' && label !== 'www')
  const base = labels.length > 1 ? labels[labels.length - 2] : labels[0] ?? host
  return base.charAt(0).toUpperCase() + base.slice(1)
}

export function isMcpHeaderName(name: string): boolean {
  return HEADER_NAME.test(name) && !TRANSPORT_HEADER.test(name)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
