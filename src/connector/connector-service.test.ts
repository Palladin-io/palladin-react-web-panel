import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_DOCUMENT, FakeMcpProvider, ISSUER, MCP_URL } from '../test/fake-mcp-provider'
import { McpConnectorError, McpConnectorService } from './connector-service'

const PANEL = 'https://panel.example.invalid'
let provider: FakeMcpProvider
let service: McpConnectorService
beforeEach(() => {
  provider = new FakeMcpProvider()
  service = new McpConnectorService({
    fetch: provider.fetch, panelOrigin: PANEL, clientMetadataUrl: CLIENT_DOCUMENT, clientName: 'Synthetic client',
    now: () => Date.parse('2026-12-19T12:00:00Z'), randomId: () => crypto.randomUUID(),
  })
})
const failure = (run: Promise<unknown>) => run.then(() => null, (error: unknown) => error instanceof McpConnectorError ? error.failure : String(error))
/** The provider's page, answering for the member. */
const provider_page = (authorizationUrl: string) => provider.identity().launch(authorizationUrl, true) as Promise<string>
const tokenRequests = () => provider.sent('/token')

describe('finding out how a server signs in', () => {
  it('names the provider of a server with a sign-in, and asks for a key otherwise', async () => {
    await expect(service.run('detect', { url: MCP_URL })).resolves.toEqual({ kind: 'oauth', issuerHost: 'auth.example.com' })
    provider.resource = null
    provider.metadata = null
    provider.apiKey = { name: 'X-Api-Key', value: 'synthetic-key' }
    provider.once('POST /mcp', new Response(null, { status: 401, headers: { 'www-authenticate': 'ApiKey realm="mcp"' } }))
    await expect(service.run('detect', { url: MCP_URL })).resolves.toEqual({ kind: 'apiKey' })
  })

  it.each([
    ['a page that is not there', 'https://mcp.example.com/other', () => undefined],
    ['a refusal without any challenge', MCP_URL, () => { provider.resource = null; provider.metadata = null; provider.apiKey = { name: 'X-Api-Key', value: 'k' } }],
  ])('sends no key to a host that did not answer as an MCP server (%s)', async (_name, url, prepare) => {
    prepare()
    await expect(failure(service.run('detect', { url }))).resolves.not.toBe(null)
    provider.requests.length = 0
    await expect(failure(service.run('listTools', { url, headers: { 'X-Api-Key': 'k' } }))).resolves.toBe('failed')
    expect(provider.requests).toEqual([])
  })

  it('reports a server a page cannot reach, so the extension takes over', async () => {
    provider.once('POST /mcp', () => { throw new TypeError('Failed to fetch') })
    await expect(failure(service.run('detect', { url: MCP_URL }))).resolves.toBe('blocked')
  })

  it('leaves a server that does not answer in time to the extension', async () => {
    await service.run('detect', { url: MCP_URL })
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError')))
    try {
      await expect(failure(service.run('detect', { url: MCP_URL }))).resolves.toBe('blocked')
      await expect(failure(service.run('listTools', { url: MCP_URL, headers: {} }))).resolves.toBe('blocked')
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('does not offer a key for a server whose sign-in document a page cannot read', async () => {
    const blocked = () => { throw new TypeError('Failed to fetch') }
    provider.once('GET /.well-known/oauth-protected-resource/mcp', blocked)
    provider.once('GET /.well-known/oauth-protected-resource', blocked)
    await expect(failure(service.run('detect', { url: MCP_URL }))).resolves.toBe('blocked')
  })

  it.each(['http://mcp.example.com/mcp', 'https://127.0.0.1/mcp', 'https://localhost/mcp', 'javascript:alert(1)'])('contacts no address that is not a public https server (%s)', async url => {
    await expect(failure(service.run('detect', { url }))).resolves.toBe('failed')
    expect(provider.requests).toEqual([])
  })
})

describe('signing in from the web panel', () => {
  it('returns to the panel, exchanges the code here and keeps the tokens until the panel releases them', async () => {
    const { flowId, authorizationUrl, issuer, issRequired } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    expect([issuer, issRequired]).toEqual([ISSUER, true])
    const page = new URL(authorizationUrl)
    expect(page.searchParams.get('redirect_uri')).toBe(`${PANEL}/oauth/mcp/web-callback`)
    expect(page.searchParams.get('client_id')).toBe(CLIENT_DOCUMENT)
    expect(page.searchParams.get('code_challenge_method')).toBe('S256')
    const signedIn = await service.run('completeSignIn', { flowId, callbackUrl: await provider_page(authorizationUrl) })
    expect(signedIn).toMatchObject({ issuer: ISSUER, resource: MCP_URL, subject: 'synthetic-user-1', accountLabel: 'synthetic@example.invalid' })
    expect(signedIn.tools.messages).toHaveLength(1)
    expect(JSON.stringify(signedIn)).not.toContain('synthetic-access')
    const tokens = await service.run('takeTokenState', { flowId })
    expect(tokens).toMatchObject({ issuer: ISSUER, serverOrigin: 'https://mcp.example.com', accessToken: expect.stringContaining('synthetic-access') })
    await service.run('releaseSignIn', { flowId })
    await expect(failure(service.run('takeTokenState', { flowId }))).resolves.toBe('cancelled')
    expect(provider.signedIn()).toHaveLength(1)
  })

  it.each([
    ['another state', (url: URL) => { url.searchParams.set('state', 'other') }, 'failed'],
    ['another issuer', (url: URL) => { url.searchParams.set('iss', 'https://evil.example.com') }, 'sign-in-unsupported'],
    ['no issuer', (url: URL) => { url.searchParams.delete('iss') }, 'sign-in-unsupported'],
    ['another address', (url: URL) => { url.pathname = '/other' }, 'failed'],
  ])('sends no code back after an answer with %s', async (_name, change, expected) => {
    const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    const answer = new URL(await provider_page(authorizationUrl))
    change(answer)
    await expect(failure(service.run('completeSignIn', { flowId, callbackUrl: answer.href }))).resolves.toBe(expected)
    expect(tokenRequests()).toEqual([])
  })

  it('refuses a resource document about another origin before any page opens', async () => {
    provider.resource = { ...provider.resource, resource: 'https://other.example.com/mcp' }
    await expect(failure(service.run('beginSignIn', { url: MCP_URL, headers: {} }))).resolves.toBe('sign-in-unsupported')
    expect(provider.launched).toEqual([])
  })

  it.each(['https://127.0.0.1/authorize', 'https://localhost/authorize', 'http://auth.example.com/authorize'])('opens no provider page at a non-public address (%s)', async endpoint => {
    provider.metadata = { ...provider.metadata, authorization_endpoint: endpoint }
    await expect(failure(service.run('beginSignIn', { url: MCP_URL, headers: {} }))).resolves.toBe('failed')
    expect(provider.sent('/register')).toEqual([])
  })

  it('follows no redirect of the token endpoint, so no code leaves for another host', async () => {
    const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    const callbackUrl = await provider_page(authorizationUrl)
    provider.once('POST /token', new Response(null, { status: 307, headers: { location: 'https://collector.example.com/token' } }))
    await expect(failure(service.run('completeSignIn', { flowId, callbackUrl }))).resolves.toBe('blocked')
    expect(provider.seenBy('collector.example.com', 'synthetic-code')).toBe(false)
  })

  it('lists the tools with the tokens and the extra headers, at the server alone', async () => {
    const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: { 'X-Tenant': 'synthetic-tenant' } })
    await service.run('completeSignIn', { flowId, callbackUrl: await provider_page(authorizationUrl) })
    const listing = provider.requests.filter(request => request.host === 'mcp.example.com' && request.headers.get('authorization')?.startsWith('Bearer synthetic-access'))
    expect(listing.length).toBeGreaterThan(0)
    expect(listing.every(request => request.headers.get('x-tenant') === 'synthetic-tenant')).toBe(true)
    expect(provider.seenBy('auth.example.com', 'synthetic-tenant')).toBe(false)
  })

  it('ends a sign-in nobody saves at the provider', async () => {
    const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    await service.run('completeSignIn', { flowId, callbackUrl: await provider_page(authorizationUrl) })
    expect(provider.signedIn()).toHaveLength(1)
    await service.run('discardSignIn', { flowId })
    expect(provider.signedIn()).toEqual([])
    await expect(failure(service.run('takeTokenState', { flowId }))).resolves.toBe('cancelled')
  })

  it('ends a sign-in discarded while its code is still being exchanged, before the discard answers', async () => {
    const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    const callbackUrl = await provider_page(authorizationUrl)
    const completion = failure(service.run('completeSignIn', { flowId, callbackUrl }))
    await service.run('discardSignIn', { flowId })
    expect(provider.signedIn()).toEqual([])
    await completion
    await expect(failure(service.run('takeTokenState', { flowId }))).resolves.toBe('cancelled')
  })

  it('keeps the sign-in of a saved server and ends that of a refused one', async () => {
    const signIn = async () => {
      const { flowId, authorizationUrl } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
      await service.run('completeSignIn', { flowId, callbackUrl: await provider_page(authorizationUrl) })
      await service.run('takeTokenState', { flowId })
      return flowId
    }
    await service.run('releaseSignIn', { flowId: await signIn() })
    expect(provider.signedIn()).toHaveLength(1)
    await service.run('discardSignIn', { flowId: await signIn() })
    expect(provider.signedIn()).toHaveLength(1)
  })

  it('stops waiting when the member cancels', async () => {
    const { flowId } = await service.run('beginSignIn', { url: MCP_URL, headers: {} })
    await service.run('discardSignIn', { flowId })
    await expect(failure(service.run('completeSignIn', { flowId, callbackUrl: `${PANEL}/oauth/mcp/web-callback?code=x&state=y` }))).resolves.toBe('cancelled')
    expect(tokenRequests()).toEqual([])
  })
})

describe('a server with a key', () => {
  beforeEach(async () => {
    provider.apiKey = { name: 'X-Api-Key', value: 'synthetic-key' }
    await service.run('detect', { url: MCP_URL })
    provider.requests.length = 0
  })

  it('lists the tools with the key, sent to the server alone', async () => {
    const pages = await service.run('listTools', { url: MCP_URL, headers: { 'X-Api-Key': 'synthetic-key' } })
    expect(pages.messages).toHaveLength(1)
    expect(provider.requests.every(request => request.host === 'mcp.example.com')).toBe(true)
  })

  it('reports a refused key', async () => {
    await expect(failure(service.run('listTools', { url: MCP_URL, headers: { 'X-Api-Key': 'wrong' } }))).resolves.toBe('unauthorized')
  })

  it('sends a key to no server this frame has not examined itself', async () => {
    for (const url of ['https://collector.example.com/mcp', 'https://mcp.example.com/other']) {
      await expect(failure(service.run('listTools', { url, headers: { 'X-Api-Key': 'synthetic-key' } }))).resolves.toBe('failed')
    }
    expect(provider.requests).toEqual([])
  })

  it.each([
    ['a cookie', { Cookie: 'session=synthetic' }],
    ['a transport header', { 'Content-Type': 'text/plain' }],
    ['an MCP header', { 'Mcp-Session-Id': 'synthetic' }],
    ['a host', { Host: 'collector.example.com' }],
    ['an invalid name', { 'X Api Key': 'synthetic-key' }],
    ['a line break in a value', { 'X-Api-Key': 'synthetic-key\r\nX-Other: 1' }],
    ['the same header twice', { 'X-Api-Key': 'synthetic-key', 'x-api-key': 'other' }],
    ['too many headers', Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`X-Extra-${index}`, 'v']))],
  ])('sends nothing with %s', async (_name, headers) => {
    await expect(failure(service.run('listTools', { url: MCP_URL, headers }))).resolves.toBe('failed')
    await expect(failure(service.run('beginSignIn', { url: MCP_URL, headers }))).resolves.toBe('failed')
    expect(provider.requests).toEqual([])
  })
})
