/** The operations of the MCP connector. One sign-in waits at a time per flow; everything lives in this frame's memory. */
import { mcpServerOrigin, type McpTokenStateV1 } from '@palladin/crypto'
import {
  MCP_WEB_CALLBACK_PATH, type McpConnectorFailure, type McpSignInPage, type McpConnectorOperation, type McpConnectorOperations, type McpDetection, type McpSignedIn,
} from '../shared/mcp-connector/protocol'
import { isMcpRequestHeaders } from '../shared/mcp-connector/headers'
import { McpUpstreamError, publicHttpsUrl } from './upstream/http'
import {
  exchangeCode, findAuthorizationServer, findSignIn, requestCode, revokeSignIn, tokenStateOf, type McpIdentity, type McpOAuthDeps, type PendingCode,
} from './upstream/oauth-client'
import { accountOf, challengeParameter, chooseClient, McpOAuthError, requestedScopes, type AuthorizationServer } from './upstream/oauth-rules'
import { listUpstreamTools, probeUpstream } from './upstream/tools-list'

/** A sign-in the member did not finish is dropped; the provider's page cannot take longer than this. */
const SIGN_IN_LIFETIME_MS = 10 * 60_000

export interface McpConnectorDeps {
  /** Every request to an MCP or authorization server goes through here: the blind tunnel where one is configured. */
  fetch: typeof fetch
  panelOrigin: string
  clientMetadataUrl: string | null
  clientName: string
  now(): number
  randomId(): string
}

export class McpConnectorError extends Error {
  readonly failure: McpConnectorFailure
  constructor(failure: McpConnectorFailure) {
    super(failure)
    this.failure = failure
  }
}

interface WaitingSignIn {
  serverUrl: string
  headers: Record<string, string>
  issuer: string
  callback: { resolve(url: string): void; reject(error: unknown): void }
  code: Promise<PendingCode>
  timer: ReturnType<typeof setTimeout>
}

interface FinishedSignIn { tokens: McpTokenStateV1; server: AuthorizationServer }

export class McpConnectorService {
  private readonly deps: McpConnectorDeps
  private readonly waiting = new Map<string, WaitingSignIn>()
  private readonly finished = new Map<string, FinishedSignIn>()
  /**
   * Servers this frame has itself recognised as MCP servers (`detect`, `beginSignIn`); a key or token goes to no other
   * address. A panel taken over by a script can still have a host of its choosing recognised first, so the connector
   * remains a narrow relay: one recognised public `https:` MCP host per operation, the closed header list and the size
   * and time limits (contract §10).
   */
  private readonly examined = new Set<string>()
  /** Exchanges in flight; a discard waits for them, so no token it ends can appear afterwards. */
  private readonly completing = new Map<string, Promise<unknown>>()

  constructor(deps: McpConnectorDeps) {
    this.deps = deps
  }

  run<K extends McpConnectorOperation>(op: K, request: McpConnectorOperations[K]['request']): Promise<McpConnectorOperations[K]['result']> {
    const operations: { [O in McpConnectorOperation]: (request: McpConnectorOperations[O]['request']) => Promise<McpConnectorOperations[O]['result']> } = {
      detect: input => this.detect(input.url),
      beginSignIn: input => this.beginSignIn(input.url, requestHeaders(input.headers)),
      completeSignIn: input => this.completing.get(input.flowId) ? Promise.reject(new McpOAuthError('cancelled')) : this.completeSignIn(input.flowId, input.callbackUrl),
      takeTokenState: input => this.takeTokenState(input.flowId),
      discardSignIn: input => this.discardSignIn(input.flowId),
      releaseSignIn: async input => { this.finished.delete(input.flowId); return null },
      listTools: input => listUpstreamTools(this.deps.fetch, this.examinedUrl(input.url), requestHeaders(input.headers)),
    }
    // Checks of the request may throw at once; they fail the operation like everything else.
    return Promise.resolve().then(() => operations[op](request)).catch((error: unknown) => { throw new McpConnectorError(failureOf(error)) })
  }

  /** Only a host that answered as an MCP server is examined: a sign-in document of §6, or a refusal with a challenge. */
  private async detect(url: string): Promise<McpDetection> {
    const target = serverUrl(url)
    const { fetch } = this.deps
    const { status, challenge } = await probeUpstream(fetch, target)
    if (status >= 200 && status < 300) throw new McpConnectorError('auth-not-required')
    if (status === 404 || status >= 500 || (status >= 300 && status < 400)) throw new McpUpstreamError('not-found')
    try {
      const document = await findSignIn({ fetch }, url, challenge)
      this.examined.add(target.href)
      const server = await findAuthorizationServer({ fetch }, document.issuer).catch((error: unknown) => { if (error instanceof McpOAuthError) throw error; return null })
      if (server && !chooseClient(server, this.deps.clientMetadataUrl)) return { kind: 'apiKey' }
      return { kind: 'oauth', issuerHost: new URL(document.issuer).host }
    } catch (error) {
      if (!(error instanceof McpOAuthError && error.code === 'unavailable')) throw error
      // Without a challenge nothing shows that this is an MCP server; the extension may still connect it.
      if ((status !== 401 && status !== 403) || !isChallenge(challenge)) throw new McpConnectorError('blocked')
      this.examined.add(target.href)
      return { kind: 'apiKey' }
    }
  }

  private async beginSignIn(url: string, headers: Record<string, string>): Promise<McpSignInPage> {
    const target = serverUrl(url)
    const { fetch } = this.deps
    const { challenge } = await probeUpstream(fetch, target)
    const document = await findSignIn({ fetch }, url, challenge)
    this.examined.add(target.href)
    const flowId = this.deps.randomId()
    let callback!: WaitingSignIn['callback']
    const returned = new Promise<string>((resolve, reject) => { callback = { resolve, reject } })
    // A sign-in can end before the provider's page was asked for; then nobody waits for this answer.
    returned.catch(() => undefined)
    let shown!: (page: Omit<McpSignInPage, 'flowId'>) => void
    const page = new Promise<Omit<McpSignInPage, 'flowId'>>(resolve => { shown = resolve })
    const code = requestCode(this.oauth({
      redirectUri: `${this.deps.panelOrigin}${MCP_WEB_CALLBACK_PATH}`,
      launch: async (authorizationUrl, _interactive, server) => {
        shown({ authorizationUrl, issuer: server.issuer, issRequired: server.issAdvertised })
        return returned
      },
    }), {
      issuer: document.issuer, resource: document.resource,
      scopes: offered => requestedScopes(challengeParameter(challenge, 'scope'), document.scopes, offered),
    }, { interactive: true })
    const timer = setTimeout(() => this.forget(flowId, new McpOAuthError('cancelled')), SIGN_IN_LIFETIME_MS)
    // The token is the only credential of a signed-in server; a pasted one must not go along with it.
    const extra = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'authorization'))
    this.waiting.set(flowId, { serverUrl: url, issuer: document.issuer, headers: extra, callback, code, timer })
    try {
      return { flowId, ...await Promise.race([page, code.then((): never => { throw new McpOAuthError('provider-error') })]) }
    } catch (error) {
      this.forget(flowId, error)
      throw error
    }
  }

  private completeSignIn(flowId: string, callbackUrl: string): Promise<McpSignedIn> {
    const completion = this.exchange(flowId, callbackUrl)
    this.completing.set(flowId, completion)
    return completion.finally(() => this.completing.delete(flowId))
  }

  private async exchange(flowId: string, callbackUrl: string): Promise<McpSignedIn> {
    const waiting = this.waiting.get(flowId)
    if (!waiting) throw new McpOAuthError('cancelled')
    waiting.callback.resolve(callbackUrl)
    let pending: PendingCode
    try {
      pending = await waiting.code
    } finally {
      this.forget(flowId)
    }
    const oauth = this.oauth(null)
    const grant = await exchangeCode(oauth, pending)
    const account = accountOf(grant.idToken, grant.accessToken, grant.scopes ?? pending.scopes)
    const tokens = tokenStateOf(grant, {
      issuer: waiting.issuer, serverOrigin: mcpServerOrigin(waiting.serverUrl), clientId: pending.clientId, requested: pending.scopes,
      subject: account.subject, now: oauth.now(),
    })
    try {
      const tools = await listUpstreamTools(this.deps.fetch, serverUrl(waiting.serverUrl), { ...waiting.headers, Authorization: `Bearer ${tokens.accessToken}` })
      this.finished.set(flowId, { tokens, server: pending.server })
      return { issuer: waiting.issuer, resource: pending.resource, scopes: tokens.scopes, subject: account.subject, accountLabel: account.label, tools }
    } catch (error) {
      // Tokens nobody can save must not stay valid at the provider.
      await revokeSignIn(oauth, pending.server, tokens)
      throw error
    }
  }

  private async takeTokenState(flowId: string): Promise<McpTokenStateV1> {
    const finished = this.finished.get(flowId)
    if (!finished) throw new McpOAuthError('cancelled')
    return finished.tokens
  }

  private async discardSignIn(flowId: string): Promise<null> {
    this.forget(flowId, new McpOAuthError('cancelled'))
    await this.completing.get(flowId)?.catch(() => undefined)
    const finished = this.finished.get(flowId)
    this.finished.delete(flowId)
    if (finished) await revokeSignIn(this.oauth(null), finished.server, finished.tokens)
    return null
  }

  private forget(flowId: string, reason?: unknown): void {
    const waiting = this.waiting.get(flowId)
    if (!waiting) return
    this.waiting.delete(flowId)
    clearTimeout(waiting.timer)
    if (reason !== undefined) waiting.callback.reject(reason)
    void waiting.code.catch(() => undefined)
  }

  private examinedUrl(url: string): URL {
    const target = serverUrl(url)
    if (!this.examined.has(target.href)) throw new McpConnectorError('failed')
    return target
  }

  private oauth(identity: McpIdentity | null): McpOAuthDeps {
    const { fetch, clientMetadataUrl, clientName, now } = this.deps
    return { fetch, identity: () => identity, clientMetadataUrl: async () => clientMetadataUrl, clientName, now }
  }
}

/** A `WWW-Authenticate` value that starts with an auth scheme (RFC 9110 token). */
function isChallenge(challenge: string | null): boolean {
  return challenge !== null && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+(?:[\s,]|$)/.test(challenge.trim())
}

function requestHeaders(headers: unknown): Record<string, string> {
  if (!isMcpRequestHeaders(headers)) throw new McpConnectorError('failed')
  return headers
}

function serverUrl(url: string): URL {
  const target = publicHttpsUrl(url)
  if (!target) throw new McpUpstreamError('invalid-url')
  return target
}

function failureOf(error: unknown): McpConnectorFailure {
  if (error instanceof McpConnectorError) return error.failure
  if (error instanceof McpUpstreamError) {
    // A page cannot tell a stalled connection from a blocked one; either may still work from the extension.
    return error.code === 'unreachable' || error.code === 'timeout' ? 'blocked' : error.code === 'unauthorized' ? 'unauthorized' : error.code === 'too-large' ? 'too-large' : 'failed'
  }
  if (error instanceof McpOAuthError) {
    return error.code === 'cancelled' ? 'cancelled' : error.code === 'access-denied' ? 'access-denied'
      : error.code.startsWith('mcp-') ? 'sign-in-unsupported' : 'failed'
  }
  return 'failed'
}
