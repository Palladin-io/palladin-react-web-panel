import { MCP_WEB_CALLBACK_CHANNEL, MCP_WEB_CALLBACK_PATH, type McpSignInPage } from '../../../../shared/mcp-connector/protocol'
import { McpConnectError } from './mcp-connector'

export interface McpSignInWindow {
  /** Sends the window to the provider; only an `https:` page, never a script on this origin. */
  show(page: Omit<McpSignInPage, 'flowId'>): void
  /** The address the provider sent the window back to. */
  answer: Promise<string>
  close(): void
}

/**
 * Opened in the member's click, before the provider is known, so the browser lets it open. It starts on this
 * origin, drops its opener there and later receives the answer on this origin: no message ever crosses origins.
 */
export function openMcpSignInWindow(browser: Window = window): McpSignInWindow | null {
  const popup = browser.open(MCP_WEB_CALLBACK_PATH, 'palladin-mcp-sign-in', 'popup,width=520,height=720')
  if (!popup) return null
  const channel = new BroadcastChannel(MCP_WEB_CALLBACK_CHANNEL)
  const expected = `${browser.location.origin}${MCP_WEB_CALLBACK_PATH}?`
  let request: { state: string; issuer: string; issRequired: boolean } | null = null
  const answer = new Promise<string>((resolve, reject) => {
    channel.onmessage = ({ data }: MessageEvent<{ callbackUrl?: unknown }>) => {
      const url = data?.callbackUrl
      if (!request || typeof url !== 'string' || !url.startsWith(expected)) return
      const parameters = new URL(url).searchParams
      const states = parameters.getAll('state')
      // Another tab may sign in at the same time; only the answer to this window's own request is taken.
      if (states.length !== 1 || states[0] !== request.state) return
      // This request's answer from another provider is a mix-up: it never reaches the connector.
      const issuers = parameters.getAll('iss')
      const issuerOk = issuers.length === 0 ? !request.issRequired : issuers.length === 1 && issuers[0] === request.issuer
      if (issuerOk) resolve(url)
      else reject(new McpConnectError('sign-in-unsupported'))
    }
  })
  return {
    show: ({ authorizationUrl, issuer, issRequired }) => {
      const page = new URL(authorizationUrl)
      const state = page.searchParams.get('state')
      if (page.protocol !== 'https:' || !state) throw new Error('Sign-in page is not https')
      request = { state, issuer, issRequired }
      popup.location.href = page.href
    },
    answer,
    close: () => {
      channel.close()
      if (!popup.closed) popup.close()
    },
  }
}
