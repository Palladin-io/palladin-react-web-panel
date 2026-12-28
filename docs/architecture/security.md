# Security: CSP, headers & token storage

This doc is the deep reference for the web panel's browser-side security posture.
Quick rules live in `AGENTS.md` under **Security**; the details are here.

## Content-Security-Policy & security headers

The CSP is delivered as **HTTP response headers** from the `public/_headers`
template (Cloudflare Pages / Netlify `_headers` format). During a production
build, Vite replaces the public-asset placeholder with the validated origin of
`VITE_PUBLIC_ASSET_URL` and the connection placeholder with the exact origins of
`VITE_API_URL` and `VITE_SIGNALR_HUB_URL` (HTTP negotiation plus the corresponding
WebSocket origin). API origins are not shared implicitly across environments.
HTTPS is required except for loopback HTTP. Self-hosted builds may explicitly set
`PALLADIN_ALLOW_INSECURE_HTTP_CONNECTIONS=true` to admit the exact configured
HTTP API/SignalR origins and matching `ws://` endpoint. It defaults to false,
does not add wildcard origins, bypass mixed-content/TLS rules or replace the
separate HTTP consent in extension Settings. SHA-256 for encrypted
presentation assets and agent-icon checksums uses the portable shared crypto
helper, including on HTTP pages without SubtleCrypto. Credentials, query strings,
fragments, whitespace and wildcard hosts are rejected. Missing build configuration
does not grant a default API or public-asset origin. An empty
`VITE_PUBLIC_ASSET_URL` also rejects catalog image URLs in the browser; the
local asset service is selected explicitly in `.env.example`. The completed file ships in `dist/` but is **not** enforced by Vite
or by a `<meta>` tag — it only takes effect when a host that understands
`_headers` serves the site.

### ⚠️ Keep it in sync

`_headers` is the single source of truth for which external origins the app may
talk to. The moment a code change starts loading from / connecting to a **new**
origin (analytics host, OAuth provider, CDN, WebSocket endpoint, font source,
image host…), the matching CSP directive MUST be updated in the same PR — or the
browser silently blocks the request in staging/prod (it works locally under
`vite dev`, which serves no CSP, so the breakage only shows up after deploy).

PR reviewers: treat a new external origin without a matching `_headers` update as
a blocking finding.

### Why each directive is what it is

| Directive | Value | Reason |
|-----------|-------|--------|
| `default-src` | `'self'` | Deny-by-default baseline. |
| `script-src` | `'self' 'wasm-unsafe-eval' https://*.gstatic.com` | App bundle + `/init-theme.js` are self; Firebase compat scripts the SW `importScripts` from gstatic. The narrow `wasm-unsafe-eval` source permits compiling the bundled `@palladin/crypto` WebAssembly core without enabling general JavaScript `unsafe-eval`; `unsafe-inline` and `unsafe-eval` remain forbidden. |
| `connect-src` | `'self'` + API hosts + `eu.i.posthog.com/i/v0/e/` + `*.googleapis.com` + `www.gstatic.com` + `*.s3.eu-west-1.amazonaws.com` + `wss:` | XHR/fetch to the API, the consent-gated PostHog capture endpoint, FCM registration (`*.googleapis.com`), the SRI `fetch()` of the Firebase scripts (`www.gstatic.com`), the presigned `PUT` icon uploads to S3 (`*.s3.eu-west-1.amazonaws.com` — bucket in `eu-west-1`, name injected server-side so wildcarded; tighten to the exact bucket once known), and SignalR WebSocket (`wss:`). |
| `frame-src` | `moz-extension:` only when a Firefox shared-unlock Gecko ID is configured; the MCP connector origin only when `PALLADIN_MCP_CONNECTOR_ORIGIN` is configured; otherwise empty (matches nothing) | Firefox shared-unlock extension frame; the MCP connector, which alone may contact MCP servers under its own CSP (`frame-ancestors` = this panel): directly over `https:`, or with `PALLADIN_MCP_TUNNEL_URL` only through the blind tunnel's exact `wss:` origin. The panel's `connect-src` never gains `https:` or the tunnel origin. No third-party sign-in frames. |
| `img-src` | `'self' data: blob: {VITE_PUBLIC_ASSET_URL origin}` | Direct catalog icons from the configured and build-validated delivery origin, inline data URIs, and `blob:` local encrypted-icon previews. Arbitrary HTTPS image origins remain blocked. |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com` | Tailwind + our pervasive inline `style={{}}` attributes need `unsafe-inline`; Google Fonts stylesheet. |
| `font-src` | `'self' data: https://fonts.gstatic.com` | Self-hosted and data-URI compatibility fonts plus the Inter text font from Google Fonts; icons are bundled SVGs. |
| `worker-src` | `'self'` | The FCM service worker. |
| `frame-ancestors` | `'none'` | Clickjacking protection (paired with `X-Frame-Options: DENY`). |
| `object-src` | `'none'` | No plugins. |
| `base-uri` | `'self'` | Block `<base>` hijacking. |
| `form-action` | `'self'` | Forms can only submit to our own origin. |

Companion headers in the same file: `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Strict-Transport-Security` (2-year, `includeSubDomains; preload`),
`Permissions-Policy` (geolocation/mic/camera off).

## Analytics data minimization

PostHog receives only explicit, value-free UI events. Autocapture, session recording,
automatic page views/page leaves and client-side feature-flag requests are disabled.
The SDK does not save campaign or referrer parameters, and `before_send` removes current,
initial and session-entry URL/host/path/referrer properties (including nested `$set` and
`$set_once` values) from every manual event. This prevents login redirects and opaque,
one-time browser-pairing handles from reaching telemetry. Feature code must never attach
those handles, user-entered metadata, setup descriptors, secrets or credential values as
custom analytics properties.

## Subresource Integrity (SRI)

The only externally-executed scripts are the two Firebase compat bundles the
service worker loads. `importScripts()` has no `integrity` option, so
`public/firebase-messaging-sw.js` first does `fetch(url, { integrity })` (the
Fetch spec enforces SHA-384 SRI and rejects a tampered response) and only then
`importScripts` the already-validated URL. Bumping the Firebase version means
recomputing both pinned hashes — the command is in the SW file's comment.

The `@palladin/crypto` WebAssembly module and all JS are bundled by Vite from local `node_modules`,
so they are covered by the supply-chain review of `package-lock.json` + the CI
`npm audit --audit-level=high` gate, not by runtime SRI.

## Secret Key device wrapper

The identity v2 Secret Key is the only key material the web panel persists: AES-256-GCM ciphertext under a non-extractable WebCrypto key in IndexedDB `palladin-device` (`@palladin/crypto` browser device wrapper, used only via `shared/crypto/secret-key.ts`). It alone opens nothing without the password; script running in this origin could still use the wrapping key, which is the accepted residual risk of identity-kdf v3. Sign-out keeps it (like a remembered account, re-login here needs only the password), recovery replaces it, and only Settings › Security › "Remove account from this browser" deletes it and signs out. MK, Member private key and VK stay memory-only.

## Token storage

- **Access token — in memory only.** Never persisted. Startup obtains it from the cookie-only browser refresh endpoint before routing;
  subsequent 401 recovery is bound to the expected logical session.
- **Refresh token — HttpOnly cookie only.** Identity sets
  `__Host-palladin-refresh; Secure; HttpOnly; SameSite=Strict; Path=/`, without
  Domain. Web never receives it in ordinary JSON or persists it in JS storage.
  The logical `sessionId` is memory-only and is not a credential.
- **Crypto keys (MK / privateKey / VK) — never persisted.** Closing the tab or a
  session timeout destroys them; the vault must be re-unlocked.
- **Current Entry ciphertext cache — IndexedDB only.** The cache may contain
  authenticated current MemberIndex/MemberSecret/EntryKey ciphertext, encrypted
  Member key wrappers, structural heads/cursors and a finite offline-access
  context. It never contains MK, the Member private key, raw VK/EntryDEK,
  decrypted MemberIndex, Entry plaintext or a TOTP seed. Lock may retain an
  unexpired generation; lease expiry, access denial and logout delete it.
- **Session timeouts:** `useSessionTimeout` (mounted in the authenticated
  layout) locks the vault and drops the access token after 15 min idle or 8 h
  absolute, then routes to `/unlock`.
- **SignalR diagnostics:** the SDK logger is disabled because WebSocket
  transport URLs carry `access_token` in the query string. The application
  logger emits lifecycle-only diagnostics and defensively redacts query-token
  values and JWT-shaped strings before writing to the development console.

### Browser session boundary

Web session issuers, refresh, logout and refresh-bound Shared Unlock operations
use `/api/browser/`. Each request needs the exact configured `Origin` and
`X-Palladin-Browser: 1`; the API rejects missing/null/foreign origins before
binding credentials or mutating cookies. Credentialed CORS uses that same exact
allowlist. The dedicated client includes cookies, rejects redirects and never
retries login/Shared Unlock proofs. Bearer-authenticated resource APIs do not
accept cookies as authentication. Native/mobile/extension JSON endpoints remain
unchanged and never fall back to cookie credentials.

Startup removes the legacy `palladin-auth` envelope before networking. Its old
refresh token may be exchanged once through `auth/migrate`, which forces rotation
and revokes the old value. An existing cookie wins with 409 followed by refresh;
failed migration never restores the legacy credential. Access tokens, keys and
unlock limits cannot hydrate from storage. A network outage keeps the vault locked.
If startup restoration stalls, the existing startup error/reload surface appears
after ten seconds without aborting the cookie operation or clearing a captured
Entry-share capability. Its existing in-memory expiry remains unchanged; terminal
startup failure still wipes it. A later successful
response may finish startup into a locked session. Guest login/register screens
react to peer-restored sessions after revalidation and preserve the destination
through Unlock; active manual authentication owns its navigation.

Cookie writes serialize across same-origin tabs with Web Locks. Session changes
are signalled using only a logical ID, kind and nonce in localStorage. These are
revalidation/denial hints, never credentials. Logout records a durable denial,
revokes the captured cookie lineage without needing a live JWT and expires the
cookie. A failed network logout cannot silently restore on reload. A newer
explicit login supersedes that denial. Refresh and receiver commit reject a
cookie that differs from the caller's expected session.

Each resumed tab revalidates; protected content and Shared Unlock publication are
blocked during the check while keys remain unlocked. Expiry still wipes keys and
reveals the Unlock surface even if the cookie request is stalled. Same-session
refresh preserves original unlock limits.
An account/org or ordinary session replacement wipes old keys and profile caches.
A same-account, same-org Shared Unlock adoption preserves already-held keys and
deadlines after authoritative refresh, while retiring the old sharing source.
This avoids repeated handoff between tabs sharing one cookie.

Abandoned login/receiver cleanup uses `auth/discard` with the issued access token's
signed `browser_session_id`, never an exposed refresh token or arbitrary ID.
It revokes only that lineage and emits no Set-Cookie: even a matching-cookie
response could otherwise arrive after a newer login. Local key wiping is
unconditional. HttpOnly prevents direct refresh-token reads; it does not make
same-origin script execution harmless.

### HTTPS development and deployment

Deploy the compatible backend before the web cutover. Keep the API and panel
same-site under HTTPS for Strict cookies, including self-hosted installations.
Plain HTTP panel session login/Shared Unlock is no longer supported; the existing
HTTP browser-channel primitives alone do not establish a working cookie session.
Do not relax Secure or SameSite to retain the old HTTP setup.

One local setup is a trusted HTTPS reverse proxy in front of Vite and the API:

```caddyfile
https://localhost:5443 {
    tls internal
    handle /api/* {
        reverse_proxy 127.0.0.1:5000
    }
    handle /hubs/* {
        reverse_proxy 127.0.0.1:5000
    }
    handle {
        reverse_proxy 127.0.0.1:5173
    }
}
```

Trust the local CA in the development browser. Configure ignored `.env.local`
with `VITE_API_URL=https://localhost:5443` and
`VITE_SIGNALR_HUB_URL=https://localhost:5443/hubs/notifications`; configure the
API's exact `Networking:AllowedOrigins` entry as `https://localhost:5443`.
See Caddy's
[internal TLS](https://caddyserver.com/docs/caddyfile/directives/tls) and
[reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
documentation for local trust and proxy setup.

## Shared-unlock native browser channel (in progress)

The explicitly configured Chromium channel uses browser-native `runtime.connect`
to the deployment's exact extension ID. It loads no extension resource and opens
no iframe or HTTP/WebSocket endpoint. An actual built Web/Extension test passed
with the Web build's delivered CSP headers.

Firefox has a separate adapter. `VITE_SHARED_UNLOCK_FIREFOX_EXTENSION_ID` selects
the expected Gecko ID and enables `moz-extension:` only in `connect-src` and
`frame-src`; blank configuration disables both. A content-script message provides
only a candidate browser origin. Web constructs the fixed `/manifest.json` URL,
fetches it without credentials/cache/redirects, bounds the read to 64 KiB and two
seconds, and checks its canonical Gecko ID against deployment configuration.
The browser's exact iframe `MessageEvent.origin` and `source` bind messages;
payload IDs and paths cannot establish authority. Every inbound frame and the
coordinator's sensitive asynchronous boundaries recheck the canonical resource.
Iframe load/reload, removal, src mutation, `pagehide`, resource loss and Port loss
retire the route. The extension independently validates its own runtime sender,
top Web document, bridge document and browser-authored direct-parent binding.
No keys or plaintext Identity tokens live in the frame. Same-ID package replacement
remains the accepted compromised-client case, without store/profile attestation.

On 2026-09-11, the actual built Web/Extension channel and bridge-loss reconnect
passed on Firefox 155.0.1/macOS arm64 with delivered Web CSP. The later native
Identity harness passed 16 real registration/login/Entry-password/lifecycle checks
on that version, including Web close/reopen and controlled background restart.
This remains partial evidence; full OS/distribution coverage is a release gate.
Mozilla's [compatibility data](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/webNavigation.json)
places the required `getAllFrames` document/parent-document IDs at Firefox 153.
The existing extension floor is 140. The extension now implements a separate
140–152 path gated by its browser-owned getBrowserInfo result. It compares a
private boot marker from the own bridge Port against a fresh browser-addressed
current-frame response, plus an independently read isolated top-document marker.
These markers never enter Web messages or public documentBinding. Top pagehide
invalidates its marker; restoration creates a new one. Navigation, Port loss and
expired browser reads retire pending/ready routes. Firefox153+ cannot fall back
to markers when native document authority is missing.

The first real140 run passes Identity login/unlock and Entry list update but
fails actual password autofill: that existing path independently requires native
sender.documentId. Full140 Entry-password/lifecycle acceptance and review remain
open; marker unit tests or MemberIndex display do not replace those proofs.
Safari still requires a separate adapter and browser-boundary assessment.

The provider retires the Web document on `pagehide`, including BFCache entry,
and immediately wipes that document's MK/private key/access token through the
existing local expiry action. Peer Port loss and React effect teardown do not
expire an independently valid own session. No manual group event is emitted by
this document cleanup. Both transports use the common encrypted handoff and own
Identity/session coordinator. Chromium has limited real Identity/MK/Entry evidence;
the complete browser/expiry/mismatch matrix and final review remain open.


A verified manual unlock acknowledges only the prior lock reported by an
independent authenticated own-session read, after pending local closing intents
are flushed and before sharing authorization. This RAM-only checkpoint belongs
to the captured own key generation; it is not an unlock root and never enables
handoff or activity renewal. If sharing authorization fails (including429),
rootless repair may ignore only that same link's already acknowledged lock.
Every higher invalidation, logout, missing/different link and retired own key
generation remains effective. Persisted link observations and peer hints cannot
supply this checkpoint. No key, proof or checkpoint is added to durable storage.
