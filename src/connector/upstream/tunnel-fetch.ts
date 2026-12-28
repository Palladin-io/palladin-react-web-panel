/**
 * `fetch` over the blind tunnel (contract CVT-865 §14): TLS 1.3 ends here, in `@palladin/crypto/mcp-tunnel`, so the
 * tunnel service forwards ciphertext only. The tunnel never follows a redirect; `redirect: 'error'` turns one into the
 * same failure a browser fetch reports.
 */
import { createMcpTunnelFetch, type McpTunnelTicket } from '@palladin/crypto/mcp-tunnel'

export function tunnelFetch(tunnelUrl: string, requestTicket: (host: string) => Promise<McpTunnelTicket>): typeof fetch {
  const send = createMcpTunnelFetch({ tunnelUrl, requestTicket })
  return async (input, init = {}) => {
    const method = init.method ?? 'GET'
    if ((method !== 'GET' && method !== 'POST' && method !== 'DELETE') || (init.body != null && typeof init.body !== 'string')) {
      throw new TypeError('Unsupported tunnel request')
    }
    const url = input instanceof Request ? input.url : String(input)
    const response = await send(url, {
      method, headers: init.headers, ...(typeof init.body === 'string' ? { body: init.body } : {}), ...(init.signal ? { signal: init.signal } : {}),
    })
    if (init.redirect === 'error' && response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => undefined)
      throw new TypeError('Redirect refused')
    }
    return response
  }
}
