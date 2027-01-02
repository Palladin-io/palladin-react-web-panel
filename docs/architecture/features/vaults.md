# Feature: vaults

**Path:** `src/features/vaults/` — the largest feature.

## What it does
Vault and entry management: the core of the product. Users browse vaults, drill into a vault, and open individual entries to reveal/edit decrypted credentials.

## How it's organized
Three nested levels, each a split-view page with its own tab strip:
- **Vault list** → list panel + create/settings flows.
- **Vault detail** — tabs: Entries / Agents / Audit / Members / Settings.
- **Entry detail** — tabs: Details / Sharing / Agents / History / Logs.

Protocol 2 list/search and current-use data comes from the frozen sync-policy-2 stream in `sync/`: after unlock, `MemberSyncProvider` opens the Member Vault key, builds an initial snapshot, applies the closing delta, and then follows incremental deltas. Every current head is one indivisible `MemberIndex + MemberSecret + EntryKey` item accompanied by the exact current Member Vault-key wrapper and a finite authenticated offline-access context. IndexedDB stores only those authenticated ciphertext envelopes, structural metadata, access context and sequence cursors. Decrypted Vault metadata and normalized MemberIndex records live in Zustand memory and are cleared immediately on lock/logout. A MemberSecret is decrypted only for the selected Entry operation and is never projected into the list store.

After an authoritative ready sync, an unlocked account with no structural default Vault runs a bounded reconciliation attempt using the in-memory Member private key and the canonical encrypted Vault-creation protocol. A successful creation triggers one follow-up sync. Retryable failures use three bounded attempts; a `409 already exists` triggers exactly one follow-up sync and then stops automatic creation for the current unlocked provider session. This resolves a concurrent onboarding creator without creating a create/sync loop around an orphaned or temporarily invisible Vault. Locking or remounting starts a new session, and no key material is persisted by reconciliation.

The Vault list and split-view list panel consume decrypted `MemberVaultMetadata` directly from the in-memory sync store and search names/descriptions locally. The Vault Detail Entries tab likewise projects Active, Archived and Recently Deleted rows from the in-memory `MemberIndex`, including local search/sort and isolated anonymous corruption rows; tombstones and optimistic revisions flow through the same sync store. These surfaces expose locked, syncing, reset and partial-error states without falling back to server-side content search. Entry-detail consumers share the exported detail query. Active entry rows and the entry-detail page own the decrypt-on-demand logic; create/edit flows follow the inline-edit and modal conventions.

Vault Settings reads presentation exclusively from the unlocked Member sync store. Before saving, it fetches and authenticates the latest encrypted Vault summary, opens VK in memory, compares the decrypted metadata with the revision the Member edited and encrypts exactly the next revision. A stale or raced edit is never merged automatically. Settings, creation and list rendering share the canonical `builtin:` / `vault-asset:` references. Both forms show a memory-only object-URL preview and revoke it on replacement or unmount. Creation validates a selected image before creating the Vault, then uploads and commits its encrypted icon through the settings transaction. If that secondary step fails, the dialog opens the committed Vault with an explicit icon retry message; it never retries Vault creation. Custom icons use the shared encrypted-asset pipeline; a failed metadata commit compensates a definite upload, while an ambiguous lost response is reconciled before cleanup so a committed metadata reference is never broken. Superseded assets are removed only after metadata commit. Remote favicon URLs and plaintext image uploads are not accepted.

The Vault Detail Agents tab is exclusively a scoped-grant surface, not a per-Vault Discovery eligibility or synchronization control: every active organization Agent receives encrypted Discovery by protocol design, and provisioning remains background infrastructure rather than user-facing Vault UI. The tab exposes grant creation and scoped grant history, including expired and revoked grants. Protocol 2 GRANULAR grant and regrant actions produce canonical per-Entry envelopes. FULL is explicit whole-Vault trust and carries one current VK sealed to the authoritative Agent public key; VDK and EntryDEK are never disclosed, and delivery remains one audited Entry per operation.

The Vault Detail Members tab reads the structural Member directory in keyset pages of 50 (server maximum 100). It never treats organization membership as Vault membership. `Active`, `Pending`, `WaitingForRotation`, and `BlockedLastMember` are server-owned states; a removal request is never presented as completed before every affected Vault rotation commits. The current Vault stays usable during planned rotation. The organization-wide removal mutation is shared through `shared/api/organization-members-api.ts`, while the Vault feature owns only its tab hook and presentation. Success invalidates both the selected Vault directory and the organization-member cache prefix.

Create Entry uses a server-issued opaque Entry ID and builds MemberIndex, canonical MemberSecret and optional AgentDiscovery from one encrypted Agent Visibility Policy. The UI presents that policy as a simple Discovery eye toggle beside the Entry label and each discovery-safe field; it never exposes internal access-mode dropdowns. Username and URL domain are discoverable by default for Credentials. Secret values, Notes and TOTP never receive a Discovery toggle. The dedicated Credential TOTP control in Entry Details has a separate owner-facing switch allowing agents with a grant to use 2FA; this changes its encrypted grant policy, never Discovery. Editing an Entry gives every newly added custom field the same Agent access it would receive at creation (`withNewCustomFieldPolicy`), so an agent whose grant covers the Entry can use it; access already saved for an existing field is never widened. The three projections share revision 1 but use isolated keys and authenticated projection-specific scopes. The request is ciphertext-only and the backend commits the complete projection set atomically.

Entry Detail reads presentation from the in-memory MemberIndex and opens the selected current MemberSecret from the active local ciphertext generation; navigating to the detail screen is the explicit operation, while individual secret fields remain masked. Reveal, Copy and TOTP never issue a per-Entry HTTP request. A canonical Entry detail is fetched only for a mutation or while the Agents/History tab is active. Before a mutation the response revision and key version must still equal the local structural head. Edits create the next immutable MemberSecret revision and include MemberIndex or AgentDiscovery only when their canonical plaintext changed. The update is optimistic on `baseRevision`; active covering grants are paged completely and refreshed against the exact new revision in the same transaction. Refresh follows the authoritative per-grant field selection: all includes newly grantable fields; selected preserves the original allowlist and intersects it with current policy. Missing mode preserves the previous field list. Missing or stale envelope context fails closed before commit.

Refreshing the same Entry revision/key version preserves the current edit form, including unsaved TOTP, after a successful decrypt. If decryption failed, a republished sync item retries opening that head so a repaired local generation can recover. Text TOTP setup requires **Apply TOTP** (beside the input) or Enter confirmation; leaving the input only validates and never applies the seed. QR decoding also applies a resolved seed immediately. Only the active decode may apply: cancellation, unmount, disabled setup, newer image selection or text editing invalidate pending results. Create and edit omit undefined optional TOTP metadata before canonical MemberSecret encoding; seeds remain encrypted native or custom TOTP fields and never enter Discovery. The configured field uses a neutral monospace code, discreet seconds countdown, copy action and menu. The countdown is muted at 10 seconds or more and red below 10 seconds; no ring or animation is shown. Apply TOTP matches the input height. Adding TOTP while editing an existing Credential defaults the new field to derived grant access. Existing restrictions, including `never`, remain unchanged; the owner can explicitly change the dedicated 2FA switch and save without replacing or revealing the seed. Policy-only saves use the normal atomic Entry/grant refresh. Native `credential.totp` retains its field ID through editing so selected grants keep their scope. When native and custom TOTP coexist, native is pinned and custom fields retain their own IDs, values and policies.

Credit Card is canonical entry type `3`. Every writer takes its delivery policy from `deliveryPolicyFor` (new Entries) or `updatedDeliveryPolicy` (updates and import overwrites) in `shared/types/entry-type.ts`: cards, passkeys and bank accounts are always `injectOnly`, and an Agent request for a type in `isUngrantableEntryType` (card, bank account) can only be denied. Its MemberSecret contains cardholder name, PAN, expiry month/year and billing address. Optional `cvv` stores 3–4 ASCII digits (including leading zeroes) only in MemberSecret with `creditCard.cvv=never`. Create/detail/history mask it independently; Web card import/export preserves it. Old cards omit the field and remain readable. PIN fields are unsupported; general custom fields remain neutral and receive no card-specific recognition. Credit Card is excluded from public `palladin.grant-payload.v2`: current policy defaults every card field to `never`, grant UI/callers do not offer a card target, and Script references cannot select card fields. Existing legacy internal records remain readable but cannot be refreshed or widened into a new public v2 Grant. MemberIndex contains only presentation metadata. Script uses its runtime projection; Key and Credential use the standard registered Grant fields. Import/export preserves the supported card storage schema, while plaintext buffers and export intermediates are wiped with the other secrets. CSV export prefixes `'` to metadata cells starting with `=`, `+`, `-`, `@`, TAB or CR against spreadsheet formula injection; secret cells (password/value, TOTP, card number, CVV) stay byte-exact for re-import, and JSON export is never neutralised. Export (JSON and CSV) contains every decrypted Entry field: built-in fields, custom fields with id/label/type/value, description, Agent label, icon, color, Key URL and Script interpreter, execution contract and refs; JSON also carries each Entry's source `id` and the Agent field-access policy with `discoverable`. CSV appends `description`, `interpreter`, `scriptRefs`, `customFields` (JSON-encoded, byte-exact), `discoverable` and the bank account columns. The `palladin-json` importer restores Key, Credential, Credit Card, Bank account and Script entries with their built-in fields, custom fields, description, Agent label, icon, color and Key URL. Imported data is untrusted: TOTP and sign-in custom fields must match their value schemas, every item must pass the canonical MemberSecret schema (`toStorableImportDraft`) or it is dropped instead of failing the import, custom fields get fresh ids, encrypted Vault icons from the source are not carried over, and Agent access always starts from the new-Entry defaults. A file can only narrow it: `discoverable: false` (JSON field and CSV column; older JSON exports: `agentFieldAccess.agentLabel = never`) keeps the Entry hidden from Agents, everything else in `agentFieldAccess` is ignored. An overwrite from any source keeps an already hidden Entry hidden. Scripts are always discoverable. Scripts are written after every other Entry of the import (creates, archive transitions and overwrites) with `execOnly` delivery: each ref's source Entry `id` and custom-field id are rewritten onto the Entry this import wrote into the target Vault, and the field must be one the reference editor offers with Agent access other than `never`. A Script with any unresolved ref (Entry absent from the file, skipped as a conflict, failed to save, ambiguous duplicate `id`, or field dropped) or an unencodable contract is not written and is listed among the import failures with a translated reason. Conflict strategies apply to Scripts like other Entries; an overwrite never changes the Entry kind (Script ↔ non-Script is refused, because the Entry keeps its delivery policy), and a Script overwrite goes through `prepareCanonicalEntryUpdate`, so active ScriptExecution packages are rebuilt exactly as in an Entry edit. CSV carries neither Entry ids nor the execution contract, so `palladin-csv` still skips Scripts. A `public-asset:` icon names an asset of the exporting environment's catalog: import prefers this catalog's icon for the Entry hostname, otherwise keeps the source asset only when `POST api/public-assets/by-ids` confirms it (rewritten to this catalog's revision and URL), otherwise stores no icon. Palladin JSON and CSV imports honour the export lifecycle: rows with `historical` or `state: deleted` (and CSV Scripts) are skipped and tallied by reason (`historical`, `deleted`, `script`, `nonLogin`) in the preview; a Credential whose only secret is a non-empty custom field is imported; `state: archived` rows are created through the normal batch and then moved to Archive one by one through `POST …/entries/{id}/archive` (fresh canonical detail, `operation=3`, no Agent Discovery); a missing `state` means active. The Create Entry selector defaults to and lists Credential first, followed by Key, Script, Credit Card and Bank account.

Script entries carry a required Agent-visible description, a typed parameter schema and an explicit `returnResultToAgent` policy inside encrypted MemberSecret/AgentDiscovery projections. New Scripts default result return to enabled; a legacy missing flag remains disabled. Parameters contain definitions only — values arrive from the Agent runtime and never reach the web/backend request path. References are same-Vault, unique by case-insensitive environment name, exclude Script/self targets and reject process-control names such as `PATH`, `LD_*`, `NODE_OPTIONS`, `PALLADIN_*` and `CLAW_*`. Source Entry schemas are decrypted locally so credentials, keys, cards, notes, custom fields and TOTP can be selected without exposing selectors or values to the backend.

When a Script, its references, description, parameter schema or result policy changes, Entry Detail requests a value-free access impact and warns with direct/FULL Agent counts before save. The canonical update includes replacement packages for the exact active direct ScriptExecution grants affected by the changed Entry. The backend commits the new Entry revision and all packages together or rejects the operation; no partial stale Script package remains active.

Create/edit catalog selection and imports prepare their unique website hostnames through the authenticated catalog boundary before encryption. Import preparation completes before VK/VDK are opened. It has no wall-clock deadline and waits until every hostname reaches `Ready` or `Failed`; the durable queue can therefore drain even for large imports. Complete import/repair polling uses a bounded asynchronous three-second cadence and honors `Retry-After` without resetting accumulated progress. Existing-host readiness checks do not consume the backend acquisition quota, which is charged only for newly reserved hostnames. The import modal remains mounted across responsive layout changes so docking DevTools or resizing the window cannot detach the active mutation and replace progress with a fresh upload step. Entry-form previews retain their own bounded five-second phase. Only a catalog response with status `Ready` contributes `{ kind: "publicAsset", assetId, revision, url }` to `MemberSecret` and `MemberIndex`; `Failed` and catalog errors continue without an icon URL. Application subdomains retain their exact catalog identity. This is a pre-production clean cutover: test ciphertext containing the retired `{ kind: "website", hostname }` or id-only public-asset shape is intentionally reset rather than carried into the canonical schema. Catalog failure remains presentational and does not block credential persistence. Vault lists, Entry Detail, Dashboard and global search render the validated direct asset URL after decryption and never call resolve, ensure, by-id or get-by-id while reading Entries. Global search resolves encrypted custom Vault and Entry icons through the authenticated encrypted-asset pipeline, keeps plaintext image bytes in memory only, and revokes local object URLs when a result unmounts or the Vault locks. A failed image GET or encrypted-asset authentication failure falls back to the local type glyph immediately, without cache-busting retries or backend polling.

Catalog image URL validation is isolated per icon in Ensure, search and by-id responses; ordinary catalog labels, aliases and revisions use the REST contract without runtime business validation. A terminal hostname remains complete when its optional image is rejected by the configured URL boundary; valid sibling icons remain available and import continues without the rejected icon. The staging artifact requires `STAGING_VITE_PUBLIC_ASSET_URL`, matching the backend catalog's delivery namespace, so an omitted staging configuration cannot silently select the production image origin.

The import configurator exposes an explicit `VaultManage`-gated batch repair for active, authenticated Credential projections that have a `urlDomain` and no icon; the Entries list does not own this action. Entry Detail also offers a `VaultManage`-gated action for one eligible Credential. Its candidate snapshot is restricted to that Entry ID, so other iconless Entries are never included in the catalog request or mutation. The detail action is disabled while the form has unsaved edits. Repair remains a write flow, never a read-time lookup: it waits without a wall-clock deadline for catalog hostnames to become terminal before opening Vault keys, then processes each selected canonical Entry through the normal optimistic update and active-grant refresh path. The current MemberSecret is decrypted and revalidated before each update so a stale MemberIndex cannot replace a user-selected icon or mutate another Entry type. Lock-session changes abort the operation, individual corrupt/conflicted Entries are isolated, and one follow-up Member sync reconciles successful revisions.

The extension onboarding deep link `/vaults?intent=import` is resolved only after Member sync is authoritative. The panel selects the Vault carrying the server-owned `isDefault` marker, navigates to that exact Vault ID and opens the existing lazy-loaded Import Wizard. It never infers the default Vault from list order or decrypted display name. Login and unlock redirects preserve the intent.

Entry History is a separate lazy query mounted only while its tab is open. Pages contain ciphertext metadata plus the exact encrypted Entry-key envelope referenced by each immutable revision, which permits local decryption across Entry rekeys without exposing raw keys. User actor IDs resolve through the shared current/former organization member directory; Agent or unavailable actor IDs fall back to shortened prefix-and-suffix hints. A version is decrypted only after explicit reveal. Reveal renders the complete historical Entry as a read-only form — presentation, type-specific fields, custom fields, notes and Agent visibility policy — instead of an opaque revision summary or an ambiguous tab-level explanatory banner. Changing tabs, unmounting, or locking drops the selected plaintext, while temporary byte buffers are wiped. Restoring an old version uses the normal optimistic update path against the current head, including the historical color, so the old record is never mutated: the selected plaintext becomes the draft for a newly encrypted revision, and all active covering GRANULAR grant envelopes are refreshed atomically. FULL grants continue through their single Vault-key wrapper.

Archive restore decrypts one canonical MemberSecret at a time and appends a new immutable `restored` revision through the lifecycle endpoint. Discoverable Entries use the server-provided Discovery high watermark rather than the removed current projection, preventing revision reuse after archive. Bulk restore is deliberately sequential and bounded: every Entry is its own atomic backend transaction, isolated conflicts are reported per item, and the browser never retains an entire batch of decrypted secrets or EF-tracked aggregates. A lock or replacement unlock session stops the batch before any material prepared by the invalidated crypto session can be submitted.

Entry Detail deletion posts to the recoverable `/entries/{entryId}/delete` lifecycle endpoint with `baseRevision` and a newly encrypted Deleted MemberSecret/MemberIndex revision. It never publishes Agent Discovery. The fetched head must match the displayed MemberIndex revision and key version. Lock-session changes abort prepared material and in-flight transport, including token-refresh retries; only a successful server commit marks the in-memory Entry deleted and triggers Member sync.

Recently Deleted uses the cursor-paginated lifecycle endpoint in bounded pages of 100 and resolves labels only from the authenticated in-memory MemberIndex. The server supplies each retention deadline; the browser never duplicates the retention policy. A missing or corrupt local projection falls back to a shortened opaque Entry ID. Restore uses the same sequential authenticated revision flow as Archive. Permanent purge requires a dedicated confirmation and reconciles the local tombstone only after the idempotent, transactional server endpoint succeeds.

Entry Logs queries structural audit events by the composite opaque Vault and Entry IDs. Structured Agent/event/date filters are applied by the backend before cursor pagination, while free-text search stays local and is never sent as a content query. The fixed Entry label comes from MemberIndex; Agent and Member names come from local structural directories. Deleted or unavailable principals fall back to shortened prefix-and-suffix IDs. Rows reuse the canonical Audit event configuration, preserving the shared semantic color taxonomy and event meanings.

Entry Sharing lists each link as a compact, responsive table row with recipient, status, expiry, receipts and protection visible without expansion. Expanded rows hold delivery and display timestamps. A single newly created link is copied to the clipboard on opening the result dialog when the browser permits it; the copy action remains available and a failed automatic copy is reported. Multiple recipient links are never ambiguously auto-copied. On the public receiver, extension availability is presentation-only: its status probe allows the worker's full response window and rechecks after the user returns to the tab. The extension-owned confirmation remains the sole authority for saving a received copy.

## Key patterns

### MCP server Entries

An MCP server (`entryType: 'mcp'`, `ENTRY_TYPE_MCP`) is a separate slice in `mcp/`, not a variant of the
generic Entry editor. `isGenericEntryType` keeps it out of edit, reveal, copy, share, per-field grants,
Script references, import batches and overwrites; `fromMemberSecret` refuses it, because its content carries keys.
List rows read only `MemberIndex`: name, host (`urlDomain`) and icon, with the `dns` glyph as the fallback.

- `shared/crypto/mcp-server.ts` is the only place that touches MCP keys. `takeMcpServerMaterial` turns the
  state, catalog and policy key of an opened MemberSecret into core handles; `withMcpServerMaterial`
  (`mcp/mcp-material.ts`) opens them for one operation and always frees them. Never keep the MemberSecret.
- Expected values come from the session (organization), the route (Vault, Entry), the revisions next to the
  envelopes in `GET …/mcp-servers/{entryId}` and `stateKey.version` of the MemberSecret, never from an envelope.
- The stricter of the server's and the sealed `autoApproveToolChanges` applies. In approval mode the catalog
  opens only with the approval values of the sealed policy; otherwise no tool is shown.
- The token state is opened only to learn whether a refresh token exists. `useMcpServer` results hold no key,
  token, header value or query value of the address (`maskedMcpAddress`), use `gcTime: 0` and disappear on lock.
- Every policy write (`mcp/use-mcp-policy.ts`) replaces the revision on the screen. Switching automatic
  approval off approves exactly the shown catalog; switching it on re-seals a waiting proposal as the catalog.
  Requests and audit name a tool only by `toolRef`.

- A tool description (Tools tab, tool selection of grants and Agent submissions, through `McpToolText`) is the server's untrusted
  text rendered by `McpToolMarkdown` (`react-markdown`, pinned): only paragraphs, emphasis, code, lists, blockquotes, line breaks
  and headings shown as small bold text. Raw HTML is skipped, images are dropped (nothing is fetched) and a link keeps only its
  label, with no `href`. Direction controls are removed from the decoded text, so `&#x202E;` cannot reorder it. It never uses
  `rehype-raw` or `dangerouslySetInnerHTML`. The catalog change review keeps the raw text,
  so a member compares exactly what changed.

- A waiting tool change is shown by `McpCatalogChangeReview` in the Tools tab and in the Inbox dialog, with one decision
  hook. `openMcpCatalogDiff` decides what differs for the member and never relies only on the Agent's marks. Approval seals
  the proposal unchanged as the next catalog with a policy that accepts exactly it; an outdated decision reloads the server
  instead of saving. "Used by" comes from the latest tool calls in the audit log. `useDecideMcpCatalog` remembers the change
  that was opened, with its content; another one hides the buttons until the member opens it. `schemaParameters` lists every
  field and keyword of a schema, so no part of a definition changes unseen. Of the annotations only the four standard hints
  are named; others are counted. Text from Agents and servers is isolated (`Isolated`, `isolatedText`) without direction controls.
- List rows read `GET api/mcp-servers` once (`useMcpServerState`) and show only a required reconnect or a waiting change.

- A new revision of the server or of its Key makes the Agents' packages unusable, so `mcp/mcp-grant-material.ts` seals them
  again in the same request when a server or its Key changes (one failure saves nothing), and after a restore. Each package
  keeps the scope, Agent key and expiry of the members' copy (`openGrantCopy`, basis `openedScope`); only a member's decision
  that creates access names a new Agent key (`newDecision`). Another Agent key stops the whole operation
  (`McpRecipientChangedError`): after a click the member is asked to revoke and grant again, a background repair ends
  quietly. An expired grant is left out. Grants marked `needsRefresh` are repaired by the next member with both permissions
  who opens the server (`useRepairMcpGrants`); the Agents tab names those still waiting (`useMcpAccessRenewal`).
- Ending MCP access changes the server's state and policy keys (`mcp-state-key-rotation.ts`, keys from
  `shared/crypto/mcp-rotation.ts`): at once after this member revokes a grant, and when a member with both permissions opens
  a server that Palladin flags. The token state moves under a lease; the remaining grants get packages, the ended ones never.
  A lost race rotates again until this member's own rotation is committed. Revoked grants whose rotation has not
  committed are stored per account in IndexedDB (`ended-mcp-grants`, ids only; removed with the account from this browser
  or when this browser's own rotation without them commits). Every reseal and repair here leaves them out, the next
  unlock continues the rotation (`EndedMcpAccessResumer`), and after any failure Details and Agents show an error with
  a retry.
  New access to a flagged server first finishes the rotation and then asks to confirm the new revision.
- `verifiedEntryRevision` (`sync/entry-revision-floor.ts`) decides which server and Key revision may be sealed: the revision of
  the member index, unless this account has seen a higher one on this device. The floor is stored next to the ciphertext
  cache (`entry-revision-floors`), raised when the index of an MCP server or Key opens and after an own save, never lowered
  by a delta, snapshot or cache reset, and kept at sign-out; deleted only by "Remove account from this browser" (`registerAccountRemovalCleanup`). An answer with another revision, or
  an older index, stops every grant, repair, Key update, edit and MCP or Key
  restore (`McpEntryChangedError`). Such a server stays readable; Details warns and offers no change. New access also needs the revision the member reviewed (`useReviewedMcpRevision`).
- **Vault-key epoch floor:** `openMemberVaultKey` and `openVaultProjection` (`shared/crypto/vault-protocol.ts`) refuse a current
  Member wrapper whose `vaultKeyVersion` or `memberKeyGeneration` is below the highest one this account opened on this device
  (`shared/crypto/vault-key-epoch-floor.ts`), so a replayed response cannot make the panel seal under a retired Vault key. The floor
  lives per account and Vault in its own IndexedDB database, is raised only after a wrapper opens, and is kept at lock and sign-out;
  only removing the account from this browser deletes it. A new device or cleared browser data starts without one. The sync engine
  reports such a Vault as not synchronized, keeps its loaded Entries and tries again on the next pass. Reading stored Entries uses
  `openCachedMemberVaultKey`, which has no floor because the cache is one epoch behind right after a rotation; never seal with it.
- Deleting a Key or a Credential names the servers that rely on it (`useMcpDependencyWarning`). The backend knows the Key;
  only the encrypted server names its sign-in Credential, so that check opens the servers of the Vault on the device.

- Adding a server (`CreateMcpEntryModal`, its own form behind the shared type selector) reads the address or a pasted
  configuration on this device (`mcp-config-input.ts`, checked against the contract's cases; the host rule is the core's). With a
  connector configured, **Connect** connects the server from the browser (`mcp/connect/`): the panel's CSP stays as it is,
  and every request to the MCP and authorization server runs in the connector, a page on its own origin (`src/connector/`,
  built by `npm run build:connector`) framed hidden and sandboxed. The panel talks to it only over a `MessagePort` it posted to
  the exact origin, with a closed set of operations (`shared/mcp-connector/protocol.ts`); the connector holds no Vault key.
  The sign-in window opens in the click on this origin (`/oauth/mcp/web-callback`), drops its opener, goes to the provider
  and returns here; its answer reaches the panel over a `BroadcastChannel` of this origin and the connector checks address,
  `state` and `iss` and exchanges the code (PKCE). Tokens stay in the connector until the save takes them and seals them at
  once (`save-connected-mcp-server.ts`); an unsaved sign-in is revoked when the dialog closes. A key is tested with `tools/list`
  before the server and a new Key Entry are created. With `PALLADIN_MCP_TUNNEL_URL` the connector reaches servers only through
  the blind tunnel (contract CVT-865 §14): `@palladin/crypto/mcp-tunnel` ends TLS 1.3 in the connector and the tunnel forwards
  ciphertext, so servers without CORS connect too. The connector's CSP then allows only the tunnel's `wss:` origin; the
  panel's CSP is unchanged. For every tunnel connection the connector asks the panel over the port for a ticket
  (`mcp-tunnel-tickets.ts`): only during an operation the panel started, for its server and at most three other hosts
  (resource metadata, authorization server), at most sixteen per operation. The panel computes the host commitment in
  `shared/crypto/mcp-tunnel.ts` and sends only it to `POST api/mcp-tunnel/tickets`. A server the connector cannot reach,
  and every server without a connector, continues in the extension. `mcp-extension-handover.ts`
  is the only sender of `palladin.mcp.handover.v1`: an address and a name for a new server, opaque IDs for a saved one. Headers
  and keys of a pasted configuration are never sent; the form lists the headers to enter again.
- **Reconnect** in Details uses the same handover. Without the extension both show its store page and the CLI command.

- **Edit** (`McpEntryEditForm`, `use-update-mcp-server.ts`) saves name, description, icon and, for a server with an API key,
  the address, header and Key Entry. The state, catalog and policy keys stay; every active grant gets a package of the new
  revision, so a member without `GrantManage` cannot save a server that agents use. The same key at another host needs a
  confirmation that names both hosts. Extra headers need an answer, keep or remove, before the server moves to another
  origin; `editMcpServerSecret` refuses to save without it. A new address of a signed-in server, or another kind of sign-in, continues in the
  extension. A save is based on the revision the form was opened with; after a conflict the typed text stays.
- Palladin JSON export holds the configuration of a server (`mcpServerConfig`): address, sign-in settings, headers, notes and
  custom fields, whether Agents discover the server, and the Key or sign-in Entry only when it is in the same file. Keys, token state, catalog and tool
  decisions never leave. CSV skips servers and the dialog counts them. Import (`import/mcp.ts`, `importedMcpServerSecret`)
  creates every server on its own, after the Keys, with fresh keys, an empty catalog and no account or registered client from the file: OAuth starts as
  `reconnectRequired`, an API key is linked to the imported Key Entry. A server that cannot be saved is named in the
  result; a server never overwrites an existing Entry.

### Entry types added by a newer client

`openMemberIndex` reports a type this build does not know as `unsupported`; `normalizeEntryType`
maps it to `ENTRY_TYPE_UNSUPPORTED` (`ReadEntryType`), while writers accept only `EntryType`.
Such an Entry is listed with a neutral icon and can only be deleted: `useDeleteEntry` reseals its
bytes through `resealUnsupportedEntryForDeletion` without reading them. Its MemberSecret never
opens, so edit, reveal, share, grant, approval, restore and import overwrite fail closed, and
`openCurrentMemberEntrySecret` refuses it before a failed open could discard the ciphertext cache.
Export leaves it out and shows the count; Palladin JSON and CSV import skip an unknown type
(`unsupportedType`). An index that fails authentication stays `corrupt`, never `unsupported`.

### Passkey entries

Type `4` (`ENTRY_TYPE_PASSKEY`) can be listed, opened, edited, deleted, restored and read in history;
nothing in the panel creates one, and the create modal does not offer it. `MemberIndex.urlDomain`
carries the rpId and `username` the account, so search finds both. `EntryPlaintext.passkey` keeps the
opened content as a whole: an edit changes only name, icon, colour, description and notes and writes
back every other field, including `fido2Extensions` and custom fields. Every write sends the
`injectOnly` delivery policy. `PasskeyDetails` masks the private key like a password and shows a
`DangerZone` while it is revealed; its copy button puts the whole passkey on the auto-clearing clipboard as a
CXF 1.0 file (`toCxfPasskeyJson`), which the CXF import reads back (CVT-840). List rows offer no reveal or copy, only sharing.

A passkey is shared whole by link (CVT-861, `features/entry-sharing.md`); Script references do not
support it. Agent access
(CVT-858) works like for other Entries, from the Agents tab and from a pending request, but a GRANULAR passkey
Grant is exactly Inject over the whole passkey: see `features/grants.md`.

Export and import (CVT-847/848, `import/passkey.ts`):

- Palladin JSON export writes every stored passkey field under `passkey` (`passkeyFields`), and its import
  restores them. CSV has no passkey columns: export leaves passkeys out and the dialog shows how many
  ("Passkeys left out of CSV"; for JSON "Passkeys in the file"), separately from the Entries of an
  unsupported type it leaves out. CSV import skips a passkey row (`unsupportedType`).
- Bitwarden JSON: each `login.fido2Credentials` item becomes its own passkey Entry named after the
  login, next to the login itself; a login holding only passkeys imports as its passkeys (with its notes).
- FIDO CXF 1.0 JSON export (`export/cxf.ts`, export format `cxf`, file `…-cxf.json`) holds only logins
  (`basic-auth`, `totp` — native or a TOTP custom field — and `note`) and passkeys (with `fido2Extensions`), one
  item per Entry at its current revision (CXF has no versions, so previous versions are never written); the dialog counts
  every other type as "Entries CXF cannot hold left out". The export audit records the format `cxf`.
- FIDO CXF 1.0 JSON (`cxf-json`) import: per item, `basic-auth`/`totp`/`note` make one login and every
  `passkey` credential its own Entry.
- An imported private key goes through `importPasskeyPrivateKey` (`shared/crypto/passkey-import.ts`,
  the core's `normalizePasskeyPrivateKey`). A passkey that cannot be kept is never dropped silently: the
  preview lists it by name with its reason — unsupported algorithm, a non-zero Bitwarden counter or an
  incomplete passkey — and counts it under "skipped (passkeys)".
- New passkeys get the crypto contract's Agent policy in `fieldPolicy`. A passkey and a login of the
  same name never conflict; a passkey that conflicts with a stored passkey is added under a new name even
  with the Overwrite strategy, and the overwrite path refuses passkeys in both directions.

### Bank account entries

Type `7` (`ENTRY_TYPE_BANK_ACCOUNT`, wire `bankAccount`; `6` is reserved for Identity) holds IBAN, account
holder, bank name, BIC, notes and custom fields. `BankAccountFields` is the one form for create and edit:
it takes a pasted IBAN in any case and spacing and shows it in groups of four, and a wrong IBAN or BIC
blocks saving at its field. `shared/lib/iban.ts` normalizes and checks both; the Vault stores the compact
upper-case value and `null` for a cleared optional field. `MemberIndex.username` carries only the masked
IBAN (`PL61 •••• 2874`), the list subtitle; copy always gives the full IBAN without spaces.

An Agent never discovers or receives one: `toMemberSecret` writes `never` for every field (custom ones
included), `discoverable: false` and no Agent label, whatever policy the caller passed. The type is outside
grant targets, request approval, Script references and Agent-visibility controls. A FULL Grant of its Vault
still works and, as for every type, seals the whole Vault key to the Agent.

Palladin JSON and CSV carry it (`iban`, `accountHolder`, `bankName`, `bic`); an import with a wrong IBAN is
skipped and an Overwrite between a bank account and another type is refused. CXF leaves it out and counts it.

### Entry Details: read-only first, explicit edit

The Details tab opens in `components/entry-read-view.tsx` after the in-memory
decrypt: an identity card (icon, name, Vault, type, *Open website* when a URL
exists, *Edit*) and shadowless cards of label/value rows. Secrets stay masked
until revealed (cards show `•••• {last4}`), copy uses the auto-clearing secret
path, empty fields are hidden, 2FA is a regular row with a countdown, notes over
six lines collapse behind *Show all*, and Script rows show the code, injected
Vault data, parameters and result return. Agent-visibility controls appear only
in edit mode. *Edit* mounts the existing form; *Cancel* or a successful save
returns to the read view. Unsaved edits ask for confirmation on Cancel, tab
switch and router navigation. A decrypt failure shows the existing banner.
The URL field carries *Find website icon* as a trailing action.

### Global Entries

Global Entries and the per-Vault split panel share `EntryNavigationRow` and
`EntryListHeader`: selected appearance, row geometry, icon rendering, title,
count and Add action are defined once. Every Entry list has the multi-select
`EntryTypeFilter`; an empty selection means every type, including `unsupported`,
and a corrupt row matches no selected type. Vault navigation uses the same
`SELECTED_NAVIGATION_CARD_CLASSES` token. The global count covers the full
active index, independent of the search query and type filter.

`/entries` is a separate sidebar destination before Vaults. Its active-only list
joins all accessible in-memory MemberIndex projections with their Vault names.
Search and the type filter match the per-Vault navigation panel; alphabetical
ordering is fixed and local. Reset Vaults are excluded and a
corrupt projection remains an anonymous, non-interactive row. Rendering grows
in windows of 100 without truncating the searchable index.

Entry links retain the canonical Vault/Entry route with `from=entries`. The
detail's wide master panel and narrow back action preserve the global list
context. Search, type filter and scroll are memory-only and reset with the
crypto session. Custom icons use `VaultPresentationIcon`, shared with global
search, and the existing authenticated asset pipeline.

Global creation first shows a searchable Vault chooser, then mounts the
existing `CreateEntryModal` bound to that Vault. Completion closes the flow
without navigating away from Entries. With an authoritative empty Vault list,
the chooser offers the existing Vault creation dialog and returns to selection.
No backend endpoint, secret-list projection or persistent plaintext cache is
introduced.

CVT-573: Credential form defaults, canonical Entry sealing and discovery
projection delegate to the same shared package exports as extension capture.
The form adapter maps canonical field IDs into the existing web UI vocabulary;
it does not define a second Credential default policy. Cross-consumer tests cover
create/update decryptability and independent key-wrapper revisions. Other Entry
types keep their existing Entry sealer; plaintext parsing/projection and complete
Script package construction use the shared current-contract adapters. The
manifest pins registry version 0.15.0 (see the sign-in method section).

- **Zero-knowledge local use:** Reveal, Copy and TOTP atomically read only the selected complete current head from IndexedDB, authenticate its access context and structural revision/key bindings, open VK/EntryDEK/MemberSecret in shared crypto code, and keep plaintext in component memory only.
- **Strict Vault-detail binding:** the encrypted detail contract accepts the server-owned canonical `metadataRevision` and requires it to equal the authenticated Member Vault Metadata envelope revision before any key material is opened.
- **No read-time detail fetch:** list-row intent no longer prefetches canonical Entry details. Canonical detail queries remain crypto-session-scoped for mutation, Agents and History flows, but current secret use is served only by the authenticated local generation.
- **Bounded Member sync:** pages contain at most 200 items, responses fail above 4 MiB, at most two pages can be in flight and page processing stays below the 16 MiB additional-memory budget. The per-profile current-Entry cache rejects a page atomically above 512 MiB. Projection work runs in chunks of 25 with at most four concurrent AEAD operations, and each chunk yields to the browser. The unlocked account index fails closed above 10,000 actual heads; it is never silently truncated. Either profile resource-limit failure deletes every locally readable generation before the synchronization error is exposed.
- **Atomic completeness:** snapshot pages build a private cache namespace; the namespace becomes active only after its closing delta commits. Each page commits complete heads, access context and cursor in one IndexedDB transaction. Lease or read-time cleanup compare-and-deletes only the exact inspected namespace, sequence and authority, so it cannot remove a concurrently advanced generation or its pending replacement. `resetRequired` deletes the affected active generation before staging a replacement, and a tombstone cannot be undone by a delayed head in the same generation.
- **Finite offline authority:** the cache accepts only exact `disabled`, `1h`, `4h` or `24h` leases bound to authenticated JWT/Vault/Member/key/policy authority. `disabled` permits local use only for a connected, successfully synchronized unlocked generation. Persisted maximum wall time plus a process-monotonic observation prevents more than five minutes of clock rollback from extending a lease. Exact expiry, excessive rollback, access denial, corruption or scope/revision/key mismatch clears decrypted memory and deletes the affected ciphertext generation. Logout atomically deletes every active and staging namespace for the profile.
- **Offline local search:** the unlocked, normalized MemberIndex supports local search across 10,000 entries. Optimistic projections reconcile by monotonic MemberIndex revision and never write plaintext to IndexedDB.
- **Freshness:** the SignalR `ReceiveVaultSyncInvalidation` hint and a SignalR reconnect schedule an all-Vault incremental sync; bursts coalesce into one in-flight pass plus at most one follow-up. The hint payload is ignored: it is untrusted, grants nothing, and only the authenticated REST delta is applied. Unlock, `online` and visibility regain still refresh immediately; a 15-minute poll for a visible, online tab only backstops lost hints.
- **Agent Discovery reconciliation:** each pass lists Vaults and reads every Vault's lightweight provisioning list (`GET api/vaults/{id}/discovery/agents`, all pages). Only a Vault with at least one `pending` Agent is fetched in full and has its keys opened, with unchanged envelope/binding verification. Its signing key is loaded through `loadVaultSigningKey`, which first migrates an Ed25519 Vault key to the hybrid suite; manifests are always the hybrid format naming the Agent's current `agentSigningKey` (an Agent without that publication is skipped like a read-only-suite Agent). Triggers: unlock, `AGENT_DISCOVERY_RECONCILE_EVENT`, `agent_approved` notification (SignalR or foreground FCM), Vault sync invalidation, SignalR reconnect, `online`, visibility regain and a 15-minute visible/online backstop.
- **Staged member removal:** a successful DELETE means requested, not removed. The Members tab refreshes structural status and pending rotations without key material every 30 seconds while open, immediately on a Vault sync hint or SignalR reconnect, and after an own removal request; distinguishes active processing from paused/error state, and exposes the last-capable-Member blocker without disabling normal Vault use. After the request it offers the key rotation the removal requires (`useAccessRemovedPrompt`).
- **Key rotation (`rotation/`):** `RotationHost` in the authenticated shell renders the access-removed prompt and the rotation dialog. Entry points: Agent deactivation/deletion and Member removal prompts, the Inbox card, the warning action in the Vault header, the rotation zone in Vault settings with Key history (`GET api/vaults/{id}/key-rotations`) and Settings › Security › "Rotate all keys". For Vaults the user cannot rotate the dialog shows only counts and the Members who can (`pending/other-vaults`); the backend never names those Vaults, and "Needs permission" comes from the rotators' effective permissions in the organization member list. `RemoveMemberDialog` asks `removal-preflight` and blocks removing the last person with access; a failed check does not block, because the backend enforces it. Flow and security rules: `key-flows.md` › Planned Vault key rotation. The prompt opens only once `pending` or `pending/other-vaults` names the removed principal; the backend creates those rotations after the removal, one Vault at a time, so `useAccessRemovedPrompt` looks for about 20 seconds and otherwise leaves it to the Inbox card. After a removal, and again when the prompt opens, the rotation lists refresh every 2 seconds for 20 seconds. A successful run ends only after the lists were read again, so a Vault that turned up meanwhile is offered next. A `403` on the rotation lists stops retries and polling.
- **Atomic encrypted Vault creation:** a server-issued opaque ID scopes one client-generated VK, VDK and private-key set. The create request contains encrypted metadata and key envelopes only; the resulting Vault enters the UI through normal Member sync. Custom presentation assets use the dedicated encrypted protocol-2 flow.
- **Create completion:** after the server confirms creation (or idempotent reconciliation finds the committed Vault), the dialog closes and routes directly to that returned Vault ID; it never guesses the new Vault from list ordering.
- Split-view layout (3 pages) and an inline entry-detail tab strip — both candidates for the shared `SplitView` / `DetailTabBar` (see component-catalog).

## Cross-feature deps

Individual Entry sharing is being implemented separately from Agent grants.
Its whole-Entry projection, snapshot crypto and secret-link bootstrap boundary
are documented in [entry-sharing.md](entry-sharing.md). The sender's separate
Sharing tab and creation dialog now call the lifecycle API on the feature branch.
The guest receiver, bounded RAM login/signup continuation and explicit save-copy
are also connected. A verified/unlocked account selects an existing destination
Vault or types a new name in the save dialog; creation is explicit on Save and
uses the normal encrypted Create Vault flow. After the copy is confirmed, the
public route opens that exact Entry in the same tab. Sharing aborts its transport
on disposal.
Native handoff, real auth/HTTP E2E and cross-client acceptance remain pending;
this is not a released sharing feature.

- Imports `OrgGrantsPanel` and the grant dialogs from `grants` for the Agents tabs.
- Exports `useVaults` / `useVault` / `useEntries`, consumed by `audit`.

Trusted API presentation metadata is kept separate from cryptographic decoding: Vault counts/default marker/dates and historical actors/retention policy do not gate ciphertext acceptance. Unknown history actors display their shortened ID. Rotation and encrypted-asset outer responses accept additive fields; canonical crypto descriptor verification, recipient bindings, byte/page budgets and digest checks remain unchanged.

### Credential sign-in methods (`palladin.signin.v2`)

Login/Credential entries support multiple encrypted methods, including separate
accounts at one provider. Each is a stable-ID custom field containing
`{ provider, account, entry }`; the optional provider Entry reference is chosen
explicitly. New and explicitly edited recognized methods use v2. Untouched v1,
malformed and unknown-version fields retain their data, ID spelling and policy.
The shared `@palladin/crypto` contract owns value validation, allowed access and
canonical Discovery projection. Provider Entry references use lowercase UUIDs;
custom method IDs retain their existing hexadecimal case.

`SignInMethodField` appears last after Notes in the create form, with a heading
and `AddButton`. In edit mode Entry Details renders it `inline` directly after the username and
password: nothing when no method exists, otherwise full-width "Sign in with {provider}" cards
(account, provider logo at the end opening the editor) with no heading or add action. The
read-only `EntryReadView` shows each method as a "Sign in with {provider}" row with the
account and the provider logo, without a copy action. The modal
uses provider-logo tiles, explicit local provider-account rows and a manual/unspecified
option, with shared controls, `ModalShell` and `DialogFooter`. The safe initial
Google provider never selects a linked account. Account/provider changes
clear the linked Entry. Cancel drops the complete local draft, including the
visibility switch. Save and remove affect only the selected field ID; neighboring
methods, opaque fields and existing access remain unchanged. The generic custom
field editor hides recognized methods and retains malformed/future values as
read-only opaque fields. Read-only history renders every recognized method,
without linked-account prose. Entry lists have no new provider marks.

`useSignInAccountCandidates` uses active local MemberIndex Credentials on the
provider's registrable domains, excludes the current Entry and checks the local
MemberSecret discoverability flag. It never selects a provider account
automatically or merges accounts by email. Selecting an Entry sets its reference
and username; typing an account, changing provider or choosing Not linked drops
the reference.

Methods allow only `never` or `discovery` on Credentials. Newly added methods
follow Entry discoverability unless changed in the modal. Existing method
policies survive edits and legacy migration. Both entry-policy adapters recognize
v2; removed fields lose their policy through the canonical mapper. A v2-containing
Entry emits `signInMethods` with method IDs/provider/optional Entry references,
never provider accounts or field labels. Legacy-only singleton Discovery retains
its original `signIn` representation. Unknown versions remain fail-closed.

One or more recognized methods permit OAuth-only Credentials with empty username
and password. Removing the last recognized method restores normal validation.
Other Entry types retain their validation and do not expose this method editor.

The Login-only sign-in method editor uses a horizontally scrollable provider-logo rail with separate previous/next controls. Scrolling never changes the provider; activation is explicit. Saved method cards retain their layout and exact field identities. The scoped editor height transition follows asynchronous candidates and manual account changes without remounting controls, with reduced-motion support. The heading action uses the same `px-3` content gutter plus 1px card border as the TOTP card action. Generic provider suggestions use only the configured `VITE_CONTACT_EMAIL` and localized subject; account/Entry data is never included. Generic builds leave this optional contact unset; staging bundles require repository `CONTACT_EMAIL`, injected by the artifact workflow.

The sign-in provider caption places the configured missing-provider contact link after a `|` separator. The editor clips overflowing content to its measured animated height, so expansion does not enlarge the parent scroll region before the height transition catches up.
