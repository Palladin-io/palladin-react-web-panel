// The web panel's sign-in window. Opened empty, it first drops its opener, so the provider's page cannot reach the panel.
// Back from the provider, it removes the answer from the address at once and hands it, unread, to the panel on this
// origin, which checks it before anything else sees it.
window.opener = null
if (location.search || location.hash) {
  const callbackUrl = location.href
  history.replaceState(null, '', location.pathname)
  const channel = new BroadcastChannel('palladin-mcp-web-callback')
  channel.postMessage({ callbackUrl })
  channel.close()
  window.close()
}
