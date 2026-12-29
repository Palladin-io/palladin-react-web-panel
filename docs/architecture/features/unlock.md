# Feature: unlock

**Path:** `src/features/unlock/`

## What it does
The lock screen — the sole reachable route while `isVaultLocked === true`. Identity KDF v3 takes the master password and the device Secret Key, re-derives MK, and decrypts the member private key back into memory.

## How it's organized
One theme-aware page with a password field. The unlock hook validates the authenticated KDF state, derives via the registered password + Secret Key profile, decrypts the stored private key, and writes independent key copies into Zustand. Unsupported profiles fail closed; a password-only account shows `auth.errorAccountRecreationRequired`.

## Key patterns
- **Session ceilings:** `unlockVault` records original memory-only unlock deadlines and accepts verified inherited limits capped by Web policy. Expired limits cannot publish keys, and layout remount/refresh does not renew them.
- **Non-persisted lock state:** `isVaultLocked` is never persisted; it starts `true` on every load. Manual unlock and the verified shared-unlock installation can flip it to `false`. This is the security-critical routing primitive.
- **Auth step page:** `AuthStepShell` follows the persisted app theme; `FormInput`, `FeedbackSlot`, one accent `Button` that validates on submit (empty → required). Footer: `[QR icon] | Log out | Unlock`; "Forgot password?" is a small link under the card. An empty field or an incorrect password marks the field invalid and names the reason under it (`FieldError`). Every failed unlock is also a Sonner toast. `useFocusAfterFailure` returns focus to the field once the request settles.
- **QR unlock:** `QrSignInCard purpose="unlock"` runs the passwordless QR sign-in (key-flows § Passwordless QR sign-in). It replaces the locked session only with one of the same account and publishes the Member key without an MK.
- **Deep-link return:** the authenticated guard and session timeout forward the requested internal URL through `/unlock?redirect=…`; both normal unlock and onboarding return to it after keys are restored in memory. Unsafe or looping redirect values fall back to `/`.

## Cross-feature deps
Reads/writes `useAuthStore` (`isVaultLocked`, key setters). All route guards depend on this flag.

Password unlock also prepares fresh own shared-unlock authority through the auth
module. Local keys remain usable if sharing fails. Client/crypto session
generations and the current manual attempt reject delayed work after lock/logout/expiry, unmount or
a newer attempt. The live authenticated-session boundary now unmounts protected
content on local/peer lock or logout and routes to unlock/login with the original
internal destination. A sidebar Lock action retains the own login and records
manual shared closing; generic lock does not echo it. Restarted/rootless closing
repair, remaining shared unlock fallback UX and native end-to-end acceptance remain open.

The completed automatic Web receiver emits the localized Sonner message
“Panel unlocked by the Palladin extension.” once, after installing its own verified
session and checking that it has not been superseded. The existing root Toaster
announces politely without moving focus. No account/operation identifiers enter
the message. Manual unlock, state restoration, remount and ACK do not trigger it;
cancelled or rejected receiver attempts never reach the notification. A lost ACK
does not suppress a completed own operation or create another notification.

A retired own authorization is a local admission denial. The browser coordinator
cancels that exact handoff while keeping the verified channel, so reconnect does
not repeatedly consume/commit/revoke the same expired authority and exhaust the
server's operation limiter. Ordinary activity notifications do not restart a
completed denied attempt. A new manual source generation may negotiate a fresh
attempt, still subject to the same own expiry checks. Other receiver failures
continue to close the channel; this exception grants no keys or session rights.

If Identity issued a receiver session that fails local installation, cleanup
authenticates `/api/browser/auth/discard` with that issued session's own access
token and signed browser-session claim and revokes only that lineage. The call
omits cookies and the response never writes or deletes a cookie, so late cleanup
cannot erase a newer login. It uses the captured original API,
never the peer or current session's tokens. Cleanup remains best effort with a
two-second bound; local key wiping does not depend on the network result.


### Shared handoff after worker loss while Web is hidden

A live Web document reconnects its verified browser channel after worker loss even
when another tab is selected. The existing bounded retry backoff remains; hidden
visibility alone does not retire a valid own session. Pagehide/BFCache,
prerendering, changed origin and teardown still prevent connection and retire the
old route. Reconnecting neither counts as user activity nor renews an unlock
limit. The ordinary Identity/crypto/expiry gates still authorize every handoff.

### Chromium authority convergence

The Chromium channel negotiates browser transport v2, falling back to v1 only when
its handshake cannot be established. v2 advertises a source authorization sequence
for scheduling. A fresh manually unlocked Web session may supply its newer root to
an already-unlocked same-account Extension. The extension independently verifies
the committed sequence and identical keys, preserves its own idle/activity limits,
and adopts its own receiver session. Equal/older roots do not initiate replacement.
This prevents an unlocked Extension retaining a retired root after a newer Web
manual unlock. Existing expiry floors remain enforced when a new Web document opens.

### Unlock parity after idle

While either client holds a live unlock, the other may be unlocked from it. Own
idle erases keys and the access token but does not retire the authorization, so a
peer that is still live hands it back without a password, including to an idle or
reopened document. A handoff never exceeds the source's own idle deadline, and
receiving is not activity, so two idle clients cannot renew each other. Manual
lock/logout, OFF, disconnect and the absolute/offline ceilings (8 hours on Web)
remain durable denials that require a new password unlock.

If the first source request is rejected with an expired access token, Web refreshes
its own session and starts a fresh attempt; other rejections are not retried.

Already-unlocked Web sessions are not replacement recipients; browser cookie
commit/discard semantics are unchanged. Firefox/Safari and mixed legacy versions
retain v1 locked-receiver behavior. A document that selected v1 needs a reload to
negotiate v2 after an extension update. The encrypted handoff protocol remains v1.

### Shared-unlock state repair cadence

The link, preference and reconnect monitors re-read their own Identity state
immediately on the SignalR `ReceiveSharedUnlockInvalidation` signal (zero
arguments) and on SignalR reconnect; the link monitor also re-reads when the
document becomes visible. A five-minute interval is only a backstop for a lost
signal. The signal grants no authority: every decision still comes from the
existing own authenticated API read with its nonce, route/`assertCurrent`
checks and the one-read-per-second guard. SignalR connects only while the Vault
is unlocked, which is when lock propagation matters; a locked document relies on
peer browser hints, visibility and the backstop.

### Missing device Secret Key

Both password sign-in (signed out) and password unlock (locked) can reach the
phone / Emergency Kit step. Entering that step requests fresh negotiation once
on the existing shared-unlock channel: the manual attempt may have interrupted
the previous exchange without changing the advertised session status. The
pending account only restricts receiver selection; it is not proof of identity.
The normal verified handoff issues an independent browser session and installs
in-memory handles. Only after installation, HTTPS peers supporting
`palladin.shared-unlock.device.v1` may continue on that same attempt. An empty
device slot requests the password-proven extension Secret Key via a one-time
receipt. Both peers recheck link and preference; the panel inserts encrypted
device material only if the slot is still empty. Explicit removal reserves the
slot against automatic insertion until deliberate enrollment. Missing support,
failure or denial leaves the independent browser session intact. No SAS flow
or existing MK envelope changes.
