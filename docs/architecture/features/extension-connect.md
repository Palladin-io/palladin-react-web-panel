# Extension connect

`src/features/extension-connect/` lets the unlocked panel connect a freshly installed,
signed-out Chromium extension in the same browser profile without user interaction
(palladin-protocol `contracts/extension-connect/v1`, CVT-811/CVT-816). The only UI is
the Sonner success toast `extensionConnect.connected` ("Extension connected" /
"Wtyczka połączona"); failures show nothing and never block the panel.

## Flow

`ExtensionConnectedToast` is mounted once in the authenticated shell and starts
`startExtensionConnectLifecycle` (`connect-lifecycle.ts`):

1. While the panel is unlocked (`isVaultLocked === false`, MasterKey handle, userId and
   JWT `org_id`), the top-level, non-prerendered document calls
   `chrome.runtime.connect(VITE_SHARED_UNLOCK_EXTENSION_ID, { name: "palladin.extension-connect.v1" })`
   and sends `hello { protocol, apiOrigin, accountId }`. Firefox, Safari and builds
   without a valid 32-character Chromium ID do not start.
2. Only after an exact `request` (checked in the core by `parseExtensionConnectMessage`)
   the panel calls `POST api/browser/account/extension-connect/grants` through the main
   `api` client with `X-Palladin-Browser: 1` and the browser-set `Origin`.
3. `shared/crypto/extension-connect.ts` loads the Secret Key from the device wrapper,
   lets the core check that Identity's context repeats the panel's own API origin,
   `window.location.origin`, configured extension ID, account, organization and the
   request nonce, seals `masterKey || accountSecret` from the MasterKey handle and wipes
   the Secret Key bytes. The panel cannot open the sealed grant and forwards it unchanged.
4. The panel posts `offer` once, and shows the toast only for an `ack` with its
   outstanding `connectNonce`, then closes the Port.

## Limits and triggers

- Triggers: transition to unlocked, `pageshow`, `visibilitychange` to visible, the
  same-window wake hint `{ type: "palladin.extension-connect.wake.v1" }` (exactly that
  field, `event.source === window`, own origin, at most once per 2 s) and, after a
  disconnect not preceded by `unavailable`/`ack`, reconnect after 1 s doubling to 30 s.
- `unavailable`, `ack` and a final Identity refusal (400/403/409) stop until the next
  unlock. At most 3 grants per unlock; one Port per document.
- Lock, logout, account/organization switch (a different MasterKey handle, account or
  organization), `pagehide` and unmount close the Port and abort the attempt; an
  abandoned grant expires on the server.
- No analytics event: the backend records `be:identity:extension-connected`.

Tests use the vendored protocol vectors in
`src/shared/crypto/fixtures/extension-connect-v1/` (digest pinned in
`extension-connect.test.ts`).
