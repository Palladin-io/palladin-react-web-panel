/**
 * The panel and the MCP connector, a page on its own origin that may contact any `https:` server. The panel keeps
 * its narrow CSP; the connector holds no Vault key and offers only these operations, never a request of the panel's
 * choosing.
 */
import type { McpTokenStateV1 } from '@palladin/crypto'

/** The first message of the panel, carrying the port of every later one. */
export const MCP_CONNECTOR_HELLO = 'palladin-mcp-connector-v1'
/** The provider sends the member back here, on the panel's origin, so no opener is needed and COOP cannot cut it. */
export const MCP_WEB_CALLBACK_PATH = '/oauth/mcp/web-callback'
/** Between the sign-in window and the panel, both on the panel's origin. */
export const MCP_WEB_CALLBACK_CHANNEL = 'palladin-mcp-web-callback'

export interface McpToolPages {
  /** The raw answers: only the core reads the tools. */
  messages: string[]
  protocolVersion: string
}

export type McpDetection =
  | { kind: 'oauth'; issuerHost: string }
  | { kind: 'apiKey' }

/** The provider's page and what its answer must carry: the panel checks it before it forwards anything. */
export interface McpSignInPage {
  flowId: string
  authorizationUrl: string
  issuer: string
  /** The provider names itself in every answer; one without `iss` is refused. */
  issRequired: boolean
}

export interface McpSignedIn {
  issuer: string
  /** Exactly the string of the resource document: `auth.resource`. */
  resource: string
  scopes: string[]
  subject: string | null
  accountLabel: string | null
  tools: McpToolPages
}

export interface McpConnectorOperations {
  detect: { request: { url: string }; result: McpDetection }
  /**
   * Prepares a sign-in; the result is the provider's page for the window the member opened. `headers` are the server's
   * extra headers, sent with the tokens to list the tools.
   */
  beginSignIn: { request: { url: string; headers: Record<string, string> }; result: McpSignInPage }
  /** The address the provider sent the window back to. */
  completeSignIn: { request: { flowId: string; callbackUrl: string }; result: McpSignedIn }
  /** Hands the tokens over to be sealed at once. The connector can still end the sign-in until it is released. */
  takeTokenState: { request: { flowId: string }; result: McpTokenStateV1 }
  /** Ends a sign-in nobody will save, also one still being completed, before it answers. */
  discardSignIn: { request: { flowId: string }; result: null }
  /** The tokens may belong to a stored server now: forgotten without ending the sign-in. */
  releaseSignIn: { request: { flowId: string }; result: null }
  /** `headers` carry the key and the extra headers; they go to `url` alone. */
  listTools: { request: { url: string; headers: Record<string, string> }; result: McpToolPages }
}

export type McpConnectorOperation = keyof McpConnectorOperations

/**
 * `blocked`: the server could not be reached from a page (CORS or network); only the extension can connect it.
 * The others name what the server answered.
 */
export type McpConnectorFailure =
  | 'blocked' | 'unauthorized' | 'auth-not-required' | 'sign-in-unsupported' | 'access-denied' | 'cancelled' | 'too-large' | 'failed'

export interface McpConnectorRequest<K extends McpConnectorOperation = McpConnectorOperation> {
  id: number
  op: K
  request: McpConnectorOperations[K]['request']
}

export type McpConnectorResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; failure: McpConnectorFailure }

/**
 * The connector asks the panel for a blind tunnel ticket for one host (contract CVT-865 §14.6). Only the panel holds
 * the Palladin session; it decides, computes the host commitment and keeps the backend from learning the host.
 */
export interface McpTunnelTicketAsk { kind: 'tunnel-ticket'; id: number; host: string }

export type McpTunnelTicketAnswer =
  | { kind: 'tunnel-ticket'; id: number; ticket: string; nonce: string }
  | { kind: 'tunnel-ticket'; id: number; refused: true }
