const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
// Set by the transport itself, never by a pasted configuration or a request of the panel.
const TRANSPORT_HEADER = /^(host|accept|cookie|connection|transfer-encoding|origin|content-.*|mcp-.*)$/i
const HEADER_VALUE = /^[\x20-\x7e]{1,8192}$/
const MAX_HEADERS = 32

/** A header an MCP Entry may carry: the contract's name rule, never one the transport sets. */
export function isMcpHeaderName(name: string): boolean {
  return HEADER_NAME.test(name) && !TRANSPORT_HEADER.test(name)
}

/** What the panel may ask the connector to send: the key or token and the Entry's extra headers, nothing else. */
export function isMcpRequestHeaders(headers: unknown): headers is Record<string, string> {
  if (typeof headers !== 'object' || headers === null || Array.isArray(headers)) return false
  const entries = Object.entries(headers)
  return entries.length <= MAX_HEADERS
    && entries.every(([name, value]) => isMcpHeaderName(name) && typeof value === 'string' && HEADER_VALUE.test(value))
    && new Set(entries.map(([name]) => name.toLowerCase())).size === entries.length
}
