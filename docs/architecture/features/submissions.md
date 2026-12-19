# Feature: submissions

**Path:** `src/features/submissions/`

## What it does
Lets a member with `GrantManage` review secrets that an Agent proposed through
the Agent Submission contract (`palladin-protocol` `contracts/agent-submission/v1`):
a new Entry or a new password/value for an Entry the Agent is granted. The
backend stores only signed ciphertext; the browser verifies and decrypts locally.

The additive [plaintext v2](submissions-v2.md) also supports sparse browser-capture updates, description, and typed custom fields without changing the v1 transport.

## How it's organized
- There is no separate submissions page. The Inbox is the only surface:
  `submission_pending` is a To-do card with **Deny** and **Review**; Review opens
  `SubmissionReviewDialog` (`?review=:submissionId`, replaced in history so closing
  never reopens it). A denied submission's `submission_resolved` History card offers
  **Restore** while it is in the 30-day trash. Members without `GrantManage` see no
  decision actions; the backend stays authoritative.
- Notification metadata carries only the opaque `submissionId`; Agent name, kind,
  Entry type and target are resolved from the authorized pending/trashed lists.
  The card's **Website** row shows the target Entry's domain for updates, and for
  new Entries the host of the locally verified payload: the Inbox opens pending
  submissions through the same in-memory review query the dialog uses, so the
  plaintext lifetime is unchanged (dropped on unmount and lock). Toasts and Web Push
  open `/inbox?review=:submissionId`; the service worker builds that path locally
  from an allow-listed type and a UUID subject.
- The review dialog follows the accepted workbench design: agent card, a read-only
  `ReadCard` of proposed values (secrets masked with reveal/copy) with Type and
  Submitted last, and for a new Entry an editable band with the brand header wash
  holding the website icon, Name and a searchable `IconSelect` of writable Vaults.
  A password update shows Entry and Vault read-only instead. The website icon comes
  from `useWebsiteIcon` (public hostname only) and is stored on the approved Entry
  as its public-asset icon reference.
- A submitted MCP server (`entryType` 5, payload v3) keeps the same card and review route with its own content:
  `McpSubmissionReview` shows Agent, host on its own row, masked address, sign-in host, the account the Agent declared (label, else subject, else unknown), header names, sign-in method, masked API key with a pinned `DangerZone` that the Agent may
  have seen it, the Vault picker, and one access choice (on by default: all tools, until revoked) next to the tool list.
  The decision carries no plaintext: `useApproveMcpSubmission` reads the payload from the review query.
  `mcp-submission-approval.ts` sends the server, the Key Entry of an API key and the optional access in one request.
  `shared/crypto/mcp-create.ts` generates the state, catalog and policy keys, computes every digest itself and reopens the
  sealed token state against the approved issuer and server before anything is sent.
- `ApproverKeyReconciler` (mounted in the authenticated shell) maintains the
  organization approver key set without clicks: bootstrap when absent, wrap the
  current keys for new approvers, rotate after a removed approver, a changed
  Member key or a frozen v1/v2 key set (every new key set is the hybrid
  manifest v3, see `key-flows.md`). Compare-and-swap losers refetch and re-evaluate; each observed
  state is attempted at most three times per unlock session. Re-bootstrap of an
  `unavailable` set is always explicit (Settings → Security or the decision
  view) behind a `WarningZone`, because Agents must re-trust the new key.

## Key patterns
- **Crypto stays in `shared/crypto/agent-submission.ts`.** Approver private keys
  are opened from the caller's own wraps only for one operation and wiped in
  `finally`; they are never stored in Zustand or any query. Decrypted payloads
  live only in a `gcTime: 0` query keyed by the unlock generation and are removed
  on lock.
- **Independent authorities:** own wraps are checked against the JWT
  organization, the authenticated principal, Identity's current Member key
  version and the fingerprint derived from the in-memory Member private key; the
  opened keys must reproduce the self-signed manifest. A submission is verified
  with the Agent directory signing key (`agentSigningKey`: schema v3 only with that
  current hybrid key; frozen v1/v2 only with the Ed25519 key and only while the
  current key is Ed25519, palladin-protocol `agent-structure-signatures/v1`), the listed Agent ID and the caller's own
  approver key version/fingerprint before its DEK is opened. The signed
  `submissionId` must equal the id the client requested.
- **Agent strings are stored byte-for-byte.** Every payload string must be
  well-formed Unicode and already NFC; anything else is rejected as
  `invalid-field` when the submission is opened, before display, because Vault
  protocol 2 rejects non-NFC Entry strings and nobody may normalize a secret. Only
  a label typed by the approver is normalized. The approval builders keep a
  `secret-not-nfc` guard with a UI message as defense in depth.
- **Approval reuses Entry producers:** a new Entry uses the creation challenge and
  the shared-copy sealer `sealEntryShareCopy`, which binds the Vault response to the
  selected Vault, the JWT organization, current key coordinates and the Member
  wrapper of this principal before any key is opened; the Entry gets the canonical
  default Agent Visibility Policy. An update first requires the Entry detail and
  Vault response to match the signed target and the JWT organization, opens VK
  through the Member-bound Vault projection and reuses that same Vault response. An
  update decrypts the exact `expectedEntryRevision`, merges only the proposed
  fields (v1 leaves custom fields and TOTP untouched; v2 upserts reviewed custom fields with new IDs denied Agent access; existing policy stays untouched; a newly present Key URL gets the schema-required policy entry `never`, so it is never granted) and calls
  `prepareCanonicalEntryUpdate`, so active GRANULAR and Script grants are
  refreshed exactly like a normal edit. A moved target is a stale conflict: the
  approver may save the proposal as a new Entry or deny it.
- **Default Agent access** needs a successful Agent lookup; while it loads or after
  a failure (retryable), Approve stays disabled instead of approving without it.
  Otherwise it is one GRANULAR grant for that Entry with `inject`
  only, no expiry and no use limit. It is omitted when the Agent is inactive, or
  when an active FULL grant or an Entry grant already covers the target.
- `submission_pending` and `submission_resolved` realtime/push events invalidate
  the submission lists through the shared notification invalidation hook.
- Deny moves to the 30-day trash; restore returns the submission to pending.
  No `fe:` success analytics are emitted; the backend owns decision outcomes.

## Cross-feature deps
Uses `vaults` (creation challenge, canonical Entry detail, Member sync store,
`prepareCanonicalEntryUpdate`), `grants` (methods, active grant lookup),
`agents` (`getAgent`, `AgentAvatar`) and `notifications` (feed invalidation).
`notifications` imports the submissions barrel for the Inbox card and link;
Settings → Security composes `ApproverKeySection` through the route.
