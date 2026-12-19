import { mcpServerHost } from '../../../shared/crypto/mcp-server'

/** Server address for review: the path stays visible, query values may be secrets and are masked. */
export function maskedMcpAddress(url: string): string {
  const { origin, pathname, search } = new URL(url)
  const query = search.slice(1).split('&').filter(Boolean)
    .map((part) => part.includes('=') ? `${part.slice(0, part.indexOf('='))}=…` : '…')
  return `${origin}${pathname}${query.length ? `?${query.join('&')}` : ''}`
}

/** The host of the sign-in page when it is not the server's own; null for an API key. */
export function otherSignInHost(auth: { kind: 'oauth'; issuer: string } | { kind: 'header' }, serverHost: string | null): string | null {
  if (auth.kind !== 'oauth') return null
  const host = mcpServerHost(auth.issuer) ?? auth.issuer
  return host === serverHost ? null : host
}
