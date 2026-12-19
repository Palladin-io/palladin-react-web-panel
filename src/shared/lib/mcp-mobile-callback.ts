/** Where the mobile app's MCP sign-in returns; the app normally claims it as a Universal or App Link. */
export const MCP_MOBILE_CALLBACK_PATH = '/oauth/mcp/callback'

/**
 * When the link was not claimed, the panel opens with the sign-in code and state. Drops them from the address before
 * anything can read, log or send it; the panel then does not start here.
 */
export function dropMcpMobileCallback(browser: Window): boolean {
  if (browser.location.pathname !== MCP_MOBILE_CALLBACK_PATH) return false
  browser.history.replaceState(null, '', MCP_MOBILE_CALLBACK_PATH)
  return true
}
