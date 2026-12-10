import { credentialHost } from '@palladin/crypto'

/**
 * `urlDomain` and host matching for a stored URL: the core's credential host, only for an http(s)
 * URL that parses with its own scheme. Nothing is assumed, so it never matches more than the former
 * `new URL(url).hostname`.
 */
export function urlCredentialHost(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null
  const { protocol } = new URL(url)
  return protocol === 'https:' || protocol === 'http:' ? credentialHost(url) : null
}
