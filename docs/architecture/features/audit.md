# Feature: audit

**Path:** `src/features/audit/`

## What it does
The audit-log viewer: a searchable, filterable record of who did what. Exists as a full-width org-wide log and as embedded Home, Agent, Member, Vault and Entry variants.

## How it's organized
A paginated log list with a filter bar above it. Filtering is **server-side** (event type, agent, user, vault, date range) via the shared filter dropdown and date picker; a **client-side** free-text search runs over the already-loaded pages. Vault audit rows carry opaque entry IDs. Their labels are resolved only from the unlocked in-memory Member index, including retained soft-deleted records; unavailable, purged or corrupt records render as shortened prefix-and-suffix hints. User actors resolve through the shared organization member directory, which retains minimal identities for former members. Those decrypted labels and resolved names are never sent back as filter or export parameters. Event colors are centralized in an event-config module whose `tone()` helper maps each event type to a `--cv-*` token (the canonical audit color source). The same list renders on Home, the global log, and the Agent, Member, Vault and Entry log surfaces.

## Key patterns
- Server-side filter params + client-side text search over loaded pages; cursor pagination.
- Opaque entry IDs resolve from `member-sync-store`; lock clears the resolver source and no plaintext is persisted by Audit.
- The Entry chip and a separate login chip resolve from the exact `entryId`, so same-domain Entries stay distinguishable; unresolved Entries show `Unavailable entry · prefix…suffix`. The login is the Entry's current login; the audit record holds only the opaque Entry ID, so when the Entry changed after the event the login is marked current rather than presented as the login used then.
- User actor IDs resolve from the shared, organization-scoped in-memory directory documented in `../member-directory.md`. Missing visible IDs cause one whole-directory repair refetch, never per-row requests; unresolved actors use shortened prefix-and-suffix IDs.
- `useAuditLogPresentation` is the public presentation boundary. It composes authorized Agent/Member names with local Vault/Entry labels and is passed whole to the required `AuditLogList.presentation` prop. Never select individual resolver props at a call site; extending the presentation model must update every Audit Log surface automatically.
- `useAuditAgentNames` and `useOrgAuditResourceNames` are internal inputs to that presentation model.
- `AuditLogEntry` renders a short sentence and one line of chips in a fixed type order (agent, account, people, Entry, login, Vault, attributes); the Reason chip is last. `ChipOverflowRow` measures the chips and folds those that do not fit, including Reason, behind a "+N" toggle. Chip text stays neutral; only identity icons (Agent avatar, Entry icon, Vault icon, rendered `bare`) carry colour. The Agent, Entry and Vault chips are buttons that open the Agent page, Entry detail and Vault; hover lifts the background only. A name that does not resolve from client state (deleted or out of reach) never links. A deleted Agent keeps its write-time `agentName` from the row, because Agent names are server-visible; every other label still comes from client state.
- The collapsible details zone shows the reason first, then a 2-column (4 on wide lists) grid of every row property. Who and Event open `/audit` narrowed by the `agent`, `user` or `event` search param (the route maps them to `AuditLogPage.initialFilter`); Agent, Entry and Vault open their screens. IP address and host cells appear only when the backend supplies them.
- `useAuditGrantReasons` resolves the Agent's request reason through the same client-side grant decryption as the Inbox (`useGrantHistoryMetadata`), bound to the exact grant, Vault, Entry (none for FULL) and Agent. The plaintext reason is only rendered; it is never sent to the backend, used as a filter, logged or persisted.
- The Agent Logs tab reads `api/agents/{id}/audit-logs` (owner, guardians, `AgentManage` or `AuditView`; event type and dates server-side, people and Vaults filtered on the loaded rows). The org-wide log still requires `AuditView`.
- CSV export queues the backend async job, polls its status with capped backoff and downloads the ready file from its short-lived URL.

## Cross-feature deps
Consumes the in-memory Vault Member index for local presentation/filter labels. It exports the Agent and Member Logs panels for app-level route composition, so those features do not depend directly on Audit internals.

## Audit Log color taxonomy

When touching Audit Log UI (event colors, legend, badges), this is the
canonical mapping. Keep web and mobile clients aligned with these semantic
roles.

Semantic roles map to `--cv-*` tokens (defined in `src/index.css`, consumed via `tone()` in `src/features/audit/components/audit-event-config.ts`):

| Role | Token | Value |
|------|-------|-------|
| Success / approved | `--cv-success` | `#10B981` |
| Pending / request access (`grant.requested`) | `--cv-pending` | `#FFAB87` |
| Info | `--cv-info` | `#60A5FA` |
| Danger | `--cv-primary` | `#E54645` |
| Neutral | `--cv-neutral` | `#8A95A6` |

Rules:
- **Never hardcode hex** — always go through `tone()` / the tokens.
- Green is `#10B981` (never `#2EC4B6`).
- `agent.enrolled` = info / blue.
- Pending / peach = `grant.requested` (request access).
- Agent owners and guardians (CVT-940): `agent.owner-changed`, `agent.guardian-added` and `agent.vault-shown` are info;
  `agent.guardian-removed` and `agent.vault-hidden` are neutral. Their people come from the member directory
  (`guardianId`, `newOwnerId`, else `previousOwnerId`), the Vault name only from local member state.
- MCP servers: calls, connections and approvals are success; failures, denials, rejections and a required reconnect are
  danger; token refresh and catalog change are neutral; classification, settings and scope changes are info.

## MCP server events

The audit names a tool only by its keyed reference (`toolRef`). `mcp-audit-presentation.ts` fills the sentences and
details, and `useMcpToolNames` (vaults) resolves references on this device from the catalogs of the servers in the visible
rows that this member can open. Everything else stays a shortened code. An `interrupted` call has its own sentence, because
its result is unknown. The Logs tab of a server filters by `MCP_SERVER_EVENT_TYPES`.

A call row (`mcp.tool-called|-failed|-denied`) may carry `encryptedDetails`, the tool name and arguments the Agent
runtime sealed to the Vault Agent message key (mcp-call-details v1); Vault members receive it verbatim.
`useAuditMcpCallDetails` opens it through `shared/crypto/mcp-call-details.ts` with the Agent's current signing key from
the grant the row names (the grant must belong to the row's Agent) and checks organization and Vault Agent message key
suite from the authenticated Vault response, and Entry, grant, Agent, `eventId` and `toolRef` from the row itself, never
from the envelope. The verified tool name replaces the keyed reference for that row; the details zone shows the
arguments as plain text in a `<pre>` with a "Truncated" badge for a prefix, and omits the block for an empty argument
object. Failed and blocked call sentences name the closed-list `code` through `audit.mcpReason.*`. A row whose envelope does not open, or that
lacks one of those coordinates, says "Details unavailable" and keeps the catalog name. Plaintext stays in the
session's in-memory query cache only, removed on lock.

## Individual Entry sharing (CVT-644, feature branch)

All common log surfaces, Entry filters and the PL/EN legend include eight
`entry-share.*` events. `created` and `protection-changed` use info;
`delivered` and `confirmed` use success; `expired` and `ended` use neutral;
`revoked` and `source-access-removed` use danger. Delivery and client-display
confirmation stay separate; the latter never claims proof of human reading.

The explicit `externalRecipient` actor renders as External recipient / Odbiorca
zewnętrzny. It never resolves to the sender, Agent or organization member, even
if a row carries a legacy user ID. Only explicit user actors enter the directory
repair and user-filter options. No recipient e-mail/IP/device tracking is added.
Mobile parity and real browser/server acceptance remain release requirements.

Audit filter menus use `TypeFilterDropdown` in portal mode, anchored to the
trigger and bounded by the viewport so scroll containers cannot clip event
names or the long taxonomy list. Collapsed filters disable their menus.
