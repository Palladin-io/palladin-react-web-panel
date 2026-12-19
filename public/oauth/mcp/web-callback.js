// The web panel's sign-in window. Opened empty, it first drops its opener, so the provider's page cannot reach the panel.
// Back from the provider, it hands the answer to the panel on this origin, removes it from the address and closes.
window.opener = null
if (location.search || location.hash) {
  const channel = new BroadcastChannel('palladin-mcp-web-callback')
  channel.postMessage({ callbackUrl: location.href })
  channel.close()
  history.replaceState(null, '', location.pathname)
  window.close()
}
