# Trusted API response validation inventory

Palladin's authenticated, version-matched API is authoritative for domain state.
Ordinary REST metadata uses TypeScript contracts, not runtime response schemas.
The web client does not restate backend-owned lifecycle, status, revision or
cross-field business invariants, and must not silently filter response rows.

This inventory covers runtime validation of API responses. Form schemas, import
files, browser/DOM messages, third-party responses and decrypted ciphertext are
separate untrusted or cryptographic boundaries and remain validated.

## Decisions

| Area | Runtime validator | Decision and boundary |
|---|---|---|
| Authentication and identity KDF | `features/auth/api/auth-api.ts`, `features/auth/hooks/use-password-login.ts` | Retain the login/TOTP discriminator and the bootstrap-to-authenticated-account checks. These responses select a distinct authentication flow and are compared with the requested KDF profile plus the authenticated account before local key derivation is accepted, so they are an independent authentication and cryptographic boundary rather than display-state validation. |
| Passwordless QR sign-in | `features/auth/api/auth-api.ts` (`claimQrSignIn`), `features/auth/hooks/use-qr-sign-in.ts`, `shared/crypto/qr-sign-in.ts` | Claim states are status codes plus a typed body; the 410 reason uses exact `errors.backend.sign-in-*` keys. Before decapsulation `openQrSignInMaterial` requires that the approved claim, without its `session`, carries exactly `state` = `approved`, `accountId`, `kemCiphertext` and `ciphertext` (qr-sign-in v1 browserRules, otherwise `malformed-envelope` and the issued session is revoked). Retain the cryptographic bindings of qr-sign-in v1: the SAS and the envelope use the first `bound` accountId and this browser's own request; the approved accountId and session userId must equal it (`claimed-account-mismatch`); before keys are published the authenticated account's member public key, version and suite must match the opened key (`member-key-mismatch`), otherwise the session is cleared and revoked. Independent authority: the bound account the user confirmed through the SAS and the fresh authenticated account read. Negative tests cover both bindings. |
| Shared-unlock Identity adapter | `features/auth/shared-unlock/api.ts`, `source-authority.ts`, `receiver.ts`, `reconnect-staging.ts` | First-party responses remain typed contracts covered by provider fixtures. Crypto verifies descriptor commitments, derived member key and the full offered/consumed/committed transcript against independently selected account/org/link/browser/document/generations. Before publishing keys, every receiver (including normal/tokenless admission without a reconnect hint) uses its own newly committed JWT to read the selected link: current active epoch and invalidation barrier must still admit that committed generation. Independent authority is this fresh own Identity read plus the preselected local scope; the concrete threat is lock/logout/disconnect after commit or a forged/stale browser reconnect hint. Negative tests retain local revocation and revoke the incomplete issued session on mismatched scope/epoch/barrier, missing auth, timeout or cancellation. The Chromium coordinator is connected; full native acceptance and other platform adapters remain release-gated. |
| Extension connect | `features/extension-connect/api.ts`, `shared/crypto/extension-connect.ts` | The issue response stays an untyped opaque value passed to the core; the panel adds no response schema. Before sealing, the core requires that Identity's context repeats the panel's own configured API origin, `window.location.origin`, configured extension ID, JWT account and organization and the extension request's nonce within the 60-second lifetime (extension-connect v1 `panelRules`). Independent authority: the panel build configuration, its own session and the extension's `request`; the concrete threat is sealing the MasterKey and Secret Key under a context issued for another account, extension or origin. Port messages from the extension are another trust domain and are checked for exact contract fields. Negative tests cover each substituted binding and every inbound message vector. |
| Agents | `features/agents/api/agents-api.ts` | Agent metadata and type lists use TypeScript response contracts without runtime schemas. Retain icon-upload coordinate checks only: their URLs and sizes control a browser upload operation. |
| API keys | `features/api-keys/api/api-keys-api.ts` | Keep the supported string/integer transport normalization, preserve unknown string lifecycle values for neutral presentation and expose actions only for known actionable states. An unknown value must never be silently reclassified as revoked or activate a different mutation path. Generated plaintext keys remain a one-time authenticated response handled only by the creation flow. |
| Audit | `features/audit/api/audit-api.ts` | Typed REST pages retain every row and preserve unknown actor/event types; never coerce an unknown actor to System. An explicit structural projection omits legacy presentation names. Authorized local caches resolve names; rendering retains metadata allow-listing. No per-row validation or skip loop remains. The optional MCP `encryptedDetails` envelope is passed verbatim to the core, which verifies the Agent signature against the grant's current signing key and every binding against the row's Entry, grant, Agent, `eventId` and `toolRef` plus the authenticated Vault's organization and Agent message key; a mismatch makes only that row's details unavailable (`mcp-call-details.test.ts`, `use-audit-mcp-call-details.test.tsx`). |
| Grants | `features/grants/api/{pending-grants,grants,org-grants,grant-summary}-api.ts` | Management, pending and summary responses use TypeScript contracts. No row schema, numeric business bounds, discriminator inference or skip loop remains. Additive Entry/Script scope fields and terminal grants survive unchanged. Decode encrypted reason material separately: an unsupported/corrupt reason becomes unavailable while the grant stays visible and denyable. Approval fails before key use without readable reason material; signature, recipient, authenticated scope and coordinate verification still precede decryption/encryption. Unknown statuses remain neutral, and only explicit supported states/capabilities enable known actions. |
| Notifications and push | `features/notifications/{notifications-api,preferences-api,push-api}.ts` | REST feed, summary, preferences and push-registration responses use typed contracts without row filtering. Unknown categories and non-pending states remain visible in History. Keep value-free metadata sanitization and independently versioned SignalR/browser-push shape decoding. Categories are open strings there too: a future category must not suppress a known event or cache invalidation. Identifiers and occurrence timestamps remain transport/content checks, not REST domain validation. |
| Search | `features/search/search-api.ts` | Administrative REST search uses a TypeScript contract for Agent/Member results. The client does not revalidate backend-owned identifier format, label length or result count. Query text remains transient in the POST body; Vault/Entry search remains client-local. |
| Organization and Team | `features/settings/api/org-api.ts`, `features/teams/api/organization-invitations-api.ts`, `shared/api/organization-{member-directory,members,roles}-api.ts` | Organization settings, member lists, role catalogs and invitation responses use typed contracts. No repeated positive-number, email, role-state or authorization-version validation remains. The historical member directory explicitly projects only userId/displayName for its memory-only cache without discarding rows. |
| MCP servers | `features/vaults/mcp/mcp-api.ts`, `shared/crypto/mcp-server.ts` | Responses are TypeScript contracts checked against the vendored mcp-access v1 HTTP fixture. The sealed policy, catalog, proposal and token state are a cryptographic boundary: the core checks purpose, scope, revision, key version, catalog reference, tool digests, approval values, issuer and server origin against the session, the route and the opened MemberSecret. A token state revision lower than one seen in the same unlock session is refused as a replay. |
| Public assets | `shared/api/public-assets-api.ts` | Catalog metadata is a typed REST contract without name/alias/revision/type validators. Retain user-supplied hostname normalization and configured URL namespace/origin checks. Search, by-id and Ensure check each image URL separately: an untrusted destination is omitted without discarding sibling icons or the backend's terminal status. Only the configured immutable asset origin may be rendered or cached. Catalog failure is presentation-only and must not block Entry persistence. Preserve unknown backend-owned acquisition states as nonterminal so a forward-compatible queued state remains pollable; `ready` and `failed` are terminal. |
| Account consent and analytics | `features/privacy/consent-runtime.tsx`, `features/privacy/use-consents.ts`, `shared/lib/analytics-pause.ts` | Consent responses remain TypeScript contracts. Capture uses a fresh authenticated account grant for the client-owned current notice version, bound to the independently captured login generation and freshness deadline. Invalidated/replaced query snapshots cannot authorize capture, even before React effects run. Language and former local activation records do not gate consent. A temporary memory-only form pause prevents capture during draft withdrawal or saving; cancellation restores the saved choice. These checks disable capture, never reject a response or screen. No per-device opt-in or local-storage validator remains. |
| API errors | `shared/api/error-response.ts` and HTTP status handling | Retain exact structured error-key and status matching used to classify retry/conflict/access-denied paths. It never treats arbitrary substrings or exception text as authority and does not validate a successful domain response. |
| Agent submissions | `features/submissions/api/submissions-api.ts`, `shared/crypto/agent-submission.ts` | Lists, decision results and approver-key state are typed contracts; an unknown key-set status triggers no key operation. The signed submission and approver manifest/wraps are a cryptographic boundary: closed transport/payload/manifest shapes and the contract `wireEncoding`, payload field limits, NFC label and HTTPS URL, the Agent signature against the Agent directory key, organization and Agent binding, the caller's own approver key version/fingerprint, wrapper context hashes, identity AAD and inner/outer identity equality are verified before plaintext is used. Own wraps are bound to the JWT organization, principal, Identity's Member key version and the locally derived Member fingerprint, and must reproduce the self-signed manifest. Conformance and negative tests use the vendored contract vectors. |
| Vault members | `features/vaults/api/vault-members-api.ts` | Typed REST page without UUID, page-length or lifecycle response validation. Unknown removal states render neutrally. Backend capability and authorization remain authoritative for mutations. |
| Member Vault sync | `features/vaults/sync/member-sync-api.ts` | `getEncryptedVault` rejects a detail whose Vault differs from the requested route, whose organization differs from the JWT or whose Member wrapper names another member, before any caller opens a key; the concrete threat is a server that answers with another Vault of the same member, so that secrets or a FULL grant would use that Vault's key. The Vault-key epoch has no authority in a response, so `shared/crypto/vault-protocol.ts` compares every opened current Member wrapper with the highest epoch this device opened (`vault-key-epoch-floor.test.ts`). Display counts, dates and the default-Vault marker are projected from typed metadata separately from encrypted Vault validation; ordinary metadata cannot reject valid key material. Outer key-epoch/access-context additions are ignored. Retain hard byte/page limits, authenticated access-context-to-JWT checks, route/Vault/principal/member bindings, wrapper equality, descriptor scope (key-wrapper v1 `descriptor.absentFields`: wrapper descriptors omit unselected scope identifiers, `memberKeyGeneration` and `parentDescriptorHash` when absent, and an explicit `null` is rejected; vault-v2 envelope descriptors keep explicit `null` scope identifiers), projection revision, key-version and generation bindings. These checks compare ciphertext metadata with independent request, JWT, Vault-summary or decrypted structural authority before keys/plaintext are used. The frozen policy-2 `currentRevision == memberIndexRevision` equality also remains: together with each descriptor-to-projection revision binding it makes MemberIndex + MemberSecret one indivisible current head. EntryKey wrapper `resourceRevision` is deliberately not equated with the Entry head revision. Accept shorter offline leases; reject negative or policy-exceeding leases because the JWT policy is independent authority. Access-context timestamps accept the backend NodaTime Instant UTC representation with up to nine fractional digits; transport precision must not reject an otherwise valid empty-Vault snapshot or closing delta. Lease duration is compared as integer nanoseconds so a negative or policy-exceeding fraction cannot be hidden by millisecond truncation. Unknown optional head fields are stripped instead of rejecting the complete sync page. A decrypt/parse repair carries the exact failed active generation into compare-and-delete; it never performs a fresh lookup that could remove a concurrently activated valid generation. |
| Canonical Entry, history and lifecycle | `features/vaults/api/vault-api.ts` | History actor/date and retention policy are typed metadata separate from envelope validation. Unknown actors remain visible with a shortened ID instead of being relabelled System. Presentation dates do not undergo format checks; import outcome metadata is typed without business-rule validation. Retain envelope scope and descriptor-to-head revision/key/operation bindings before decrypting current or historical secrets. The requested creation-challenge count is independent request authority and remains checked before per-Entry encryption starts. Remove Discovery high-watermark ordering and restore-response state equality: both are backend-owned mutation/lifecycle rules. Lifecycle mutation responses still require a readable current revision, and future optional outer fields are stripped. |
| Discovery provisioning | `features/vaults/api/agent-discovery-api.ts` | Retain public-key, recipient-version and known provisioning-state decoding. This state selects whether the client performs a cryptographic provisioning operation; an unknown state must fail closed instead of being guessed as pending/current. |
| Vault signing-key migration source | `features/vaults/signing-key-migration/migration-api.ts` | Transport decoding only: provisioning items as above, FULL wrappers normalized to the canonical numeric key-wrapper descriptor (registry names and `null` optionals are decoded, absent fields omitted) and the complete Script package (every signed field is required; additive and `null` fields, which the signature does not cover, are dropped). Independent authority is cryptographic: the current Vault signing key must reproduce the Vault publication, each FULL wrapper must verify with that key and match its grant, Vault and current VK version before it is re-signed, and each stored Script package must verify with that key and match its organization, Vault, grant, Agent and the Agent's recipient key version and fingerprint before any Entry is opened for its rebuild (`vault-signing-key-migration.test.ts`). The backend stays authoritative for the complete-set and compare-and-swap rules. |
| Encrypted assets | `features/vaults/assets/encrypted-asset-api.ts` | Ignore additive outer metadata fields. Retain asset/Vault/Entry identifiers, download URL checks, length, digest and encrypted-container bindings. They are independent network and cryptographic authorities before ciphertext is downloaded or image plaintext is rendered. |
| Vault key rotation | `features/vaults/rotation/rotation-api.ts` | Outer DTOs, pages, recipient records, reasons and key-epoch metadata accept additive fields; status, cause and reasons are server-owned presentation and are not checked. Retain bounded rotation sources, fencing token, epoch and source-envelope contracts. The claim's organization and Vault must equal the authenticated organization and the chosen Vault, and the current Member wrapper must bind the claim's base version and generation before any key is opened (`rotation-engine.test.ts`). A structural commit `409` is a reconciliation, not a failure. |

## Review rule

Notification metadata includes opaque `shareId` for the Inbox-only Entry receipt.
It reuses the existing value-free identifier projection: URLs and presentation
content are omitted without rejecting the REST row. A negative test rejects a
secret-bearing URL in that slot. This is a content boundary shared with independent
push decoding, not validation of backend lifecycle state.

Individual Entry sharing (`entry-share` in `@palladin/crypto`) validates decrypted
snapshot JSON and AEAD scope, not backend-owned lifecycle metadata. The requested
share ID is independent link authority; canonical source coordinates come from
the explicit delivery contract. Tampering with any AAD field, a self-consistent
packet for another requested share, extra plaintext properties, malformed byte
encodings and excessive ciphertext fail before plaintext is returned. Errors
discard schema diagnostics to avoid exposing secret values. See
`features/entry-sharing.md`. Sender and guest-recipient HTTP/UI adapters now use
typed first-party lifecycle metadata, without duplicating backend business
validators. Recipient transport separately authorizes with its guest bearer and
does not inherit account JWT/cookies/refresh. Malformed JSON diagnostics are
discarded without attaching the response, request or decoding exception; this is
error redaction, not an additional response schema. The requested link ID and
explicit canonical delivery coordinates remain the authorities for AEAD opening.

Saving a received copy (`shared/crypto/entry-share-copy-encryption.ts`) compares
target Vault envelopes against the independently captured authenticated JWT
organization, current principal, explicitly selected Vault and creation-challenge
Entry ID. Descriptor key versions/generations are bound to the explicit current
Vault epoch/member-generation contract before key use. Negative tests cover
foreign org/Vault/principal, substituted Discovery scope and stale key epochs.
These are zero-knowledge key-use checks, not duplicate REST lifecycle validators.
The snapshot/completion-form schemas validate untrusted content, not API metadata.
A Vault whose local cryptographic verification fails remains an unavailable choice
without hiding other authenticated Vaults.

Every retained cross-field check must identify an authority outside the value it
validates: authenticated request/JWT claims, route coordinates, the current
Vault summary, the decrypted structural head, a configured external origin or
a cryptographically authenticated descriptor. Equality between two ordinary
server-owned response fields is not an independent check and must be enforced
by backend tests/contracts instead.


The separate browser-message boundary in `features/auth/shared-unlock/browser-channel.ts`
uses a strict Zod ready schema plus own configured API/origin/extension ID and
locally generated nonce checks. This validates an independently versioned browser
transport, not an authenticated first-party REST response. Recipient identity
comes from the actual native `runtime.connect(configuredId)` call, not a field in
the received object. Negative tests cover substitution, extra fields, stale routes,
expiry of the handshake and document lifecycle. No new REST response validator is added.

The Web source transaction binds the operation's cryptographic scope to its
independently captured route and current own root/key generation. The crypto
helper additionally recovers Identity's descriptor with a temporary MK copy and
compares that private key to the independently held own member key. Focused tests
reject a self-consistent substituted descriptor/digest and changes in the current
root's account, organization and key revisions. This is cryptographic key-use
authority, not another implementation of Identity's response business rules.
`operation-message.ts` is an outgoing browser-protocol projection: it copies only
known public fields, silently omitting unrelated REST additions instead of
validating/rejecting those responses or forwarding them to a peer.

## Regression checks

`shared/api/trusted-responses.test.ts` covers terminal grants with unavailable
reason material, forward-compatible notification categories/states, retained
invitation addresses, server-owned seat policy, and unknown audit actors. API
suites assert all rows/cursors survive; approval-review tests assert an invalid
reason never authorizes key use. Existing crypto and browser-boundary negative
tests remain in the full suite. Provider/consumer contract checks belong before
release rather than a runtime reject-or-hide layer in authenticated clients.

Mixed-adapter regressions also cover additive rotation/recipient/epoch/access-context and encrypted-asset metadata, unknown history actors, backend retention/count values, realtime cache invalidation with a future category, and catalog sibling isolation. Existing negative tests still reject recipient-key versions, substituted envelopes, scope/revision mismatches, excessive leases and byte limits, untrusted asset URLs, and ciphertext digest mismatches.
