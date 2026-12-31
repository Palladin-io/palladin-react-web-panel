# Feature: grants

**Path:** `src/features/grants/` — the highest cross-feature dependency in the app.

## What it does
The access-control surface: agents request access to vaults/entries, and admins approve or deny those requests. Approval is where the zero-knowledge crypto re-wrapping happens.

## How it's organized
Grants are managed in one canonical `OrgGrantsPanel`, embedded in the Inbox Grants segment, the Vault and Entry Agents tabs and Agent detail; the org-wide pending queue sits alongside it. There is no separate per-Vault grants page. An Inbox grant history card's **View Access** opens `/vaults/:vaultId?tab=agents&grant=:grantId`; the panel selects that card with `SELECTED_NAVIGATION_CARD_CLASSES` and scrolls it into view, and the covered-grant footer's **Show active grant** uses the same link. The approval dialog is the heaviest piece; a policy-fields component is shared by create, approve and re-grant.

## Key patterns
- **Disjoint Protocol 2 grant material:** GRANULAR receives one per-Entry canonical payload encrypted under a fresh GrantDEK, with that GrantDEK sealed to the Agent's current encryption key in its published suite (legacy-suite Agents fail with `key-migration-pending`). FULL receives one `AgentWrappedVaultKey`: the complete current 32-byte VK sealed to that exact Agent and signed by the Vault's hybrid signing key with `signatureSuiteId` (an Ed25519 Vault key is migrated first, see `key-flows.md`). The FULL descriptor binds the Organization, Vault, Grant, Agent, access epoch, recipient key version and fingerprint, VK version, suite and purpose. The server stores ciphertext only; plaintext VK is opened only inside the native Agent runtime and never crosses into Node, MCP or the browser extension.
- **O(1) FULL creation:** after resolving the authoritative Agent key and access epoch, the unlocked client seals the current VK once and submits one direct grant request. Vault size and future Entry changes do not create additional FULL-grant material.
- **Authoritative grant discriminator:** every management DTO contains the backend's explicit `type` (`full`, `granular` or `scriptExecution`). The client consumes that TypeScript contract without a runtime row validator and never reconstructs the discriminator from nullable fields, payload shape, endpoint or persistence behavior. An unavailable encrypted reason leaves the row visible but blocks cryptographic approval before key use.
- **Field-policy enforcement:** the encrypted payload contains only fields whose policy permits the approved method. Discovery-only, member-only and `never` fields are excluded; TOTP source material is derived-only and Script source material is runtime-only. Create and approval always send `fieldSelectionMode: all` (product decision: agents receive every grantable field; the UI offers no field selection). On approval the owner may narrow or widen the requested delivery channels; only a ScriptExecution request stays limited to its requested channels. All refreshes project the current grantable fields, including later additions. Selected refreshes intersect the retained `selectedFieldIds` with current policy; missing mode preserves the previous field list. Those retained selections exist only on grants created before field selection was removed; re-grant creates an `all` grant. Refresh leaves methods, expiry and remaining uses unchanged.
- **Atomic GRANULAR refresh:** Entry updates produce the next immutable projections and the exact refreshed envelope set for active GRANULAR grants on that Entry in one backend transaction. FULL grants require no per-Entry refresh. Missing, stale or over-broad GRANULAR context fails closed and rolls the whole update back.
- **Unknown grant types stay visible:** management rows retain future discriminators. Re-grant requires a known local producer; unsupported types have a disabled action and cannot enter a fallback crypto flow. This capability check never filters the API history.
- **Pending approval capabilities:** only GRANULAR and ScriptExecution have pending approval producers. Other request types remain visible and denyable, while approval is disabled and both review and mutation reject unsupported dispatch before opening keys. FULL remains a proactive creation flow. Management list/detail labels distinguish FULL, GRANULAR, ScriptExecution and unknown types explicitly.
- **One ScriptExecution grant:** direct access to a Script creates one durable grant with `Exec` only and one complete opaque package containing the Script manifest plus all referenced current MemberSecrets. References never become independent grants. Editing the Script or any referenced Entry refreshes every affected package atomically under the same `grantId` and the next `packageRevision`; lifecycle policy and query count are preserved. A covering FULL grant remains sufficient without per-Script material.
- **MCP access (`mcpAccess`):** its own dialog, mutations (`use-mcp-grants.ts`) and endpoints; the only method is `Call` and no field policy applies. `shared/crypto/mcp-grant.ts` seals the Agent's package (the server's MemberSecret and, with an API key, its Key Entry) together with `memberScope`, the members' copy under the Vault key: tool scope, the granted Agent key, expiry and state key version. Tool names never leave those envelopes; the server sees only the scope kind.
- **MCP access permissions:** new access, approval of a request, scope changes, classifications, policy settings and
  catalog decisions need `VaultManage` and `GrantManage` (`canManageMcpAccess`); without both they are hidden or disabled.
  Denying a request and revoking access need only `GrantManage`.
- **MCP scope label:** "Read & write (no delete)" only when every covered tool is marked; otherwise, or when the tools are
  unknown, "Read & write" (`mcpScopeLabelKey`). Grant dialogs show the server's host (`McpServerHost`).
- **Change of an MCP scope:** cards open `memberScope` at the `packageRevision` of their own row (`use-mcp-grant-scopes.ts`), and a change seals the next package against exactly that revision; a stale revision reloads the card instead of replacing another member's choice. A scope that does not open falls back to `mcpScopeKind`. The Agents tab of a server also lists FULL grants whose methods allow `Call`, as access to all tools.
- **MCP access requests:** the Inbox shows a `grant_pending` item whose pending grant is `mcpAccess` as its own card (`MCP_ACCESS_PENDING`, a client-side type) and opens `McpAccessReviewDialog`. `shared/crypto/mcp-access-request.ts` verifies the signed reason and requested scope with the Agent's current signing key before approval. A member can only narrow the scope; a requested name the server does not offer is shown and never granted. `grant-not-pending` closes the request without an error.
- **Member-visible Script scope:** before a direct Script grant is submitted or reissued, the browser opens the Script locally and shows its description, parameter count, reference count, result-return policy and value-free reference coordinates (`env`, shortened `entryId` and exact `fieldId`). Failure to decrypt the current contract blocks the grant, and the reviewed Script revision must still match while the package is built. Script source and resolved secret values are never rendered or sent as plaintext.
- **Access-reason history:** pending and historical Grant responses carry only the Agent-signed `EncryptedReasonEnvelope`. The unlocked client groups rows per Vault, verifies and decrypts reasons locally (a hybrid reason only with the grant's `agentSigningKey`; approval refuses a frozen Ed25519 reason once that key is hybrid, while read-only cards still show a reason accepted before the Agent's rotation; a grant without the `agentSigningKey` publication shows no reason at all), and keeps plaintext only in TanStack Query's in-memory session cache. Lock removes that cache; cards never trust notification metadata or a server-provided plaintext reason.
- **Delivery channels (`grant-methods.ts`):** the UI names methods by where the secret goes, in display order Palladin extension (`inject` 4), Script (`exec` 2), Hermes (16), Playwright (32) and Direct (`get` 1, with a WarningZone). A granular mask may use only `GRANT_CREDENTIAL_DELIVERY_METHODS` (`0x37`); `Call` (8) belongs to FULL and MCP access, is dropped by `parseGrantMethods` and reported only by `allowsMcpCalls`. "All" is a UI shortcut that stores the explicit bits; on approval it means the requested channels. Grant badges, the Audit method chip and the Inbox card's Delivery row show channel names, never wire names.
- **Server-authoritative history footers:** cards render `canRevoke`, `canGrantAgain` and `activeCoveringGrantIds` without reconstructing coverage in the browser. Active grants offer revoke; terminal expired/consumed/denied/revoked grants offer Grant again when allowed. If a newer active Grant covers the same access, the footer explains that state and links to its detail/revoke flow. Otherwise it links to the related Agent or Vault for unavailable targets.
- **Shared re-grant path:** re-grant delegates to the same type-specific client-side creation operation as proactive access. GRANULAR posts one revision-bound envelope to the Entry endpoint, FULL posts one signed `AgentWrappedVaultKey` to the FULL endpoint, and ScriptExecution posts one complete package to the Script endpoint.
- The policy fields hold an unexported select-class constant — a candidate for the shared `FormSelect`.

- **Passkey Grants (CVT-858):** a passkey is used, never read. Approving a request or granting from the Entry
  offers only the Palladin extension channel (`PASSKEY_GRANT_METHODS`, Inject 4, without the "All" row),
  and shows `PasskeyGrantWarning` (a DangerZone in the `DialogFooter` `warning` slot) that the Agent signs in
  without further prompts while access is valid; the subtitle names the service and account (`PasskeyAccount`).
  `use-approve-grant` and `use-create-grant` refuse any other method mask, and
  `shared/crypto/grant-envelope.ts` seals GrantPayload v4 with the Entry's stored `injectOnly` delivery policy
  (v3 for every other type). Deny, revoke and re-grant work as for other Entries; Credit Cards and bank accounts stay ungrantable (`isUngrantableEntryType`).

## Cross-feature deps

CVT-573: Grant construction and grantable-field presentation delegate to
`@palladin/crypto`. Creation, approval, submission approval, import and atomic refresh use
`buildGrantEnvelope` (`shared/crypto/grant-envelope.ts`): `buildCanonicalGrantEnvelopeV4` for a passkey,
`buildCanonicalGrantEnvelopeV5` when the approved methods include Hermes (16) or Playwright (32), otherwise
`buildCanonicalGrantEnvelopeV3`, because older runtimes cannot open newer GrantPayload versions. Its encrypted `palladin.grant-payload.v3`
is v2 plus the Member's label on each granted custom field, so an Agent can
select custom fields by name; labels are never identifiers or authorization.
It contains typed TOTP source parameters for native runtime derivation, including
both primary and custom TOTP, only when the Entry policy and field selection permit it.
Plaintext and complete
ScriptExecution package producers are thin adapters to the shared current
contract, including exact Discovery references, derived TOTP and Key URL content.
No local grant or Script package crypto producer remains. The manifest and
lockfile pin the published registry release 0.27.0 (Hermes/Playwright need at least 0.25.0); clean installs do not depend
on a local tarball or a feature-branch package.

The org grants panel, grant-access dialog, and approve/deny dialogs are **exported and consumed by `vaults`** (entry/vault Agents tabs) and **`notifications`** (inline approve/deny). Approval and regrant always resolve the current Agent key metadata before producing envelopes; notification metadata is not trusted as cryptographic context. Changes here ripple into both.
