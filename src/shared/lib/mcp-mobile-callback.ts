import { MCP_WEB_CALLBACK_PATH } from '../mcp-connector/protocol'

/** Where the mobile app's MCP sign-in returns; the app normally claims it as a Universal or App Link. */
export const MCP_MOBILE_CALLBACK_PATH = '/oauth/mcp/callback'

/**
 * Both sign-in addresses have a page of their own. Should the panel open there instead, it drops the code and state
 * from the address before anything can read, log or send them, and does not start.
 */
export function dropMcpMobileCallback(browser: Window): boolean {
  const path = browser.location.pathname
  if (path !== MCP_MOBILE_CALLBACK_PATH && path !== MCP_WEB_CALLBACK_PATH) return false
  browser.history.replaceState(null, '', path)
  return true
}
