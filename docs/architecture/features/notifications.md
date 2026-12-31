# Feature: notifications

**Path:** `src/features/notifications/` — the highest cross-feature _consumer_.

## What it does

The Notification Center inbox plus the app's real-time plumbing. Surfaces grant/agent/system events and lets the user act on actionable ones inline. Also owns the SignalR connection and Web Push registration that drive live updates across the whole app.

## How it's organized

A segmented inbox (All / To-do / History / Grants) with search and the shared filter dropdown. Cards are immutable log entries; pending-grant and pending-agent cards embed inline approve/deny actions. A preferences dialog manages per-channel settings and the account-level "show agent name in push notifications" setting. The real-time layer is a singleton SignalR provider plus an invalidation hook that turns hub events into TanStack Query cache invalidations, and a Web Push hook for VAPID subscription registration.

## Key patterns

- **Card rules (all Palladin clients):** exactly four rows per type, with the title, subtitle and row labels on one line in English and Polish. A cut value keeps its full text in a tooltip. An Agent or Entry name links (`NAME_LINK_CLASSES`) only while this device knows the target (`agentLinkId`, `entryLinkId`, set by the local resolver and stripped from the wire).
- **Two complementary channels:** SignalR (in-app, tab open) and FCM-for-Web push (system notification, tab closed).
- **Value-free realtime hints:** the provider forwards `ReceiveVaultSyncInvalidation`, the zero-argument `ReceiveSharedUnlockInvalidation` and every reconnect through `shared/lib/realtime-hints.ts`; `agent_approved` is emitted by the shared `useNotificationInvalidation`, so it fires whichever transport (SignalR or foreground FCM) wins deduplication. Hint payloads are ignored and grant no authority; subscribers (Vault sync, Agent Discovery, shared-unlock monitors) only schedule reads of authoritative REST state. The connection exists only while the Vault is unlocked. If automatic reconnect gives up, the provider restarts with the capped start backoff and announces the restart as a reconnect, because subscribers poll only as a backstop.
- **Generic wire contract:** FCM carries only type/category/opaque subject/time; SignalR and Inbox may additionally carry structural opaque IDs. Server title/body, presentation names and deep links are never trusted or rendered.
- **Local resolution after unlock:** Vault and Entry presentation comes only from the in-memory Member sync store; Agent presentation comes from the authorized Agent cache. A missing or deleted reference shows "—" (or "Unknown agent"), never an ID.
- **Grant history enrichment:** structural notification IDs select authoritative Grant rows; `EncryptedReason` is decrypted only with the unlocked in-memory session key and actor IDs are resolved through the organization-scoped current/former member directory. Notification-supplied plaintext reason/actor names are stripped, never trusted, persisted, or logged.
- **Bounded cross-channel deduplication:** foreground FCM and SignalR occurrences share a bounded two-minute identity window keyed by type, subject and occurrence time.
- **Key rotation card:** there is no backend rotation notification. `useRotationNotifications` derives one read-marked card from the rotation endpoints: `key_rotation_required` while the user's own Vaults are pending (To-do, counted) or only other Members still have to rotate theirs, or nobody can (listed, not counted) (`pending`, `pending/other-vaults`), otherwise `key_rotation_completed` (History) from the removal rotations in `recent`. Manual rotations never produce a card. The To-do footer opens the rotation dialog. The "Key rotation" type filter is client-only and covers both cards. The backend summary does not know about rotation, so a pending card is added to the To-do count and the Inbox badge with `pendingRotationCount`. `pending/other-vaults` is always queried, because it has no time window while `recent` has one; a card based only on it has no date. The completed card is shown only when all three lists loaded without an error; the dialog has no completion banner, only badges, the counter and the footer.
- **Authorization-preserving navigation:** internal routes are constructed locally from opaque IDs. Grant notifications with a Vault and Grant ID open that exact Grant detail, including expired grants; older notifications without a Grant ID fall back to the Vault Agents tab. Opening a notification still passes through normal route guards and authorized endpoints.

## Cross-feature deps

Reuses the approve/deny dialogs from `grants` and `agents` for inline actions, and their queries to resolve card context. It pulls from the most other features of any surface.

REST metadata uses typed responses and never skips rows on a client schema failure. Future categories and non-pending action states stay visible in History; only an explicitly pending action-required item belongs to To-do. Metadata sanitization and independent push-message decoding remain in place. Realtime categories are open strings too, so a new category cannot suppress cache invalidation for an existing event type.

## Individual Entry receipt (CVT-644, feature branch)

`entry_share_received` is an Inbox-only update, created once by the backend after
the first client display ACK when the sender opted in. It does not add an email,
push, SignalR or toast channel, and is not proof of human reading. The PL/EN card
says that the recipient's app displayed the copy and uses the success token.
Entry/Vault labels remain locally resolved; `shareId` is not shown. View sharing
opens the source Entry with `tab=sharing` through normal authenticated guards.
The type is included in History and the type filter, without approval actions.

Mounted feed and summary observers repair every 30 seconds in the foreground;
hidden tabs and unmounted observers do not poll. This bounded REST repair covers
Inbox-only delivery without pretending it is realtime push. The per-share
checkbox remains authoritative; no global preference switch is introduced.

## Agent submissions (CVT-636)

`submission_pending` is an action-required Inbox card whose only metadata is the
opaque `submissionId`. Agent name, kind and Entry type come from the authorized
`GET /api/submissions` lists; the card offers **Deny** and **Review** (the review
dialog opens in the Inbox via `?review=`), and a trashed submission's
`submission_denied` History card offers **Restore**
(`submission_resolved` does too, for rows written by an older backend).

`submission_approved` and `submission_denied` replace the pending row and stay in
History. `decidedBy` is an opaque user ID, resolved through the organization member
directory. The approved card reads its Entry from the Member sync store; the denied
card opens the ciphertext, which stays readable for 30 days, through the in-memory
review query and shows "—" afterwards. Decisions raise no toast.
 Toasts use generic local copy
and open the review. Web Push keeps its generic lock-screen copy; the service worker
routes only `submission_pending` with a UUID subject to `/inbox?review=` and
everything else to the Inbox. Grant history cards' **View Access** selects the exact
grant in the Vault Agents tab. Decision buttons carry no icons; Deny and Approve use
the `danger` / `positive` text colours on the neutral outline.
