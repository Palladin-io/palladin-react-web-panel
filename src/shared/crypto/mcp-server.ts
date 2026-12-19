import {
  mcpApprovedToolsDigest, mcpKeyHandles, mcpServerOrigin, mcpToolAccess, mcpToolRef, openApprovedMcpCatalog, openMcpCatalog,
  openMcpCatalogProposal, openMcpTokenState, openMcpToolPolicy, sealMcpCatalog, sealMcpToolPolicy,
  type McpAuth, type McpCatalogTool, type McpCatalogV1, type McpEntryScope, type McpObjectEnvelope, type McpToolAccess,
  type McpToolPolicyV1, type MemberSecretV1,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'

export type { McpCatalogTool, McpCatalogV1, McpEntryScope, McpObjectEnvelope, McpToolAccess, McpToolPolicyV1 }
export type McpToolClassification = Exclude<McpToolAccess, 'unknown'>

/** An opened MCP MemberSecret without its key values: they exist only as core handles until {@link McpServerMaterial.release}. */
export interface McpServerMaterial {
  scope: McpEntryScope
  /** The version of both the state and the policy key; the only source of the expected `keyVersion`. */
  stateKeyVersion: number
  keys: ReturnType<typeof mcpKeyHandles>
  serverUrl: string
  auth: McpAuth
  /** Names only: a value can be a secret. */
  extraHeaderNames: string[]
  /** OAuth scopes and the header prefix: settings, not secrets. */
  scopes: string[]
  headerPrefix: string | null
  description: string | null
  signInEntryId: string | null
  release: () => void
}

/** The sealed objects of one server and the revisions the API returns next to them. */
export interface SealedMcpServer {
  autoApproveToolChanges: boolean
  policyRevision: string
  policy: McpObjectEnvelope
  catalogRevision: string
  catalog: McpObjectEnvelope
  stateRevision: string | null
  tokenState: McpObjectEnvelope | null
}

export interface OpenedMcpServer {
  policy: McpToolPolicyV1
  /** Null when the catalog does not open or is not the one a member approved; its tools must not be shown then. */
  catalog: McpCatalogV1 | null
  /** Whether the provider issued a refresh token; null for an API key and when no state can be read. */
  autoRefresh: boolean | null
}

export interface McpCatalogChanges { added: string[]; changed: string[]; removed: string[] }

/** Takes over an opened MemberSecret: the caller keeps no reference to it, because its content still holds the key values. */
export function takeMcpServerMaterial(secret: MemberSecretV1, scope: McpEntryScope): McpServerMaterial {
  if (secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { content } = secret
  const keys = mcpKeyHandles(content)
  return {
    scope, keys, stateKeyVersion: content.stateKey.version, serverUrl: content.server.url, auth: content.auth,
    extraHeaderNames: content.extraHeaders.map(({ name }) => name),
    scopes: content.auth.kind === 'oauth' ? content.auth.scopes : [], headerPrefix: content.auth.kind === 'header' ? content.auth.prefix : null,
    description: secret.description, signInEntryId: content.signInEntryId,
    release: () => { for (const key of Object.values(keys)) releaseKey(key) },
  }
}

export function openMcpServerObjects(material: McpServerMaterial, sealed: SealedMcpServer): OpenedMcpServer {
  const { scope, keys, stateKeyVersion } = material
  const policy = openMcpToolPolicy(keys.policyKey, { ...scope, policyRevision: sealed.policyRevision, stateKeyVersion }, sealed.policy)
  return { policy, catalog: openCatalog(material, sealed, policy), autoRefresh: readsRefreshToken(material, sealed) }
}

function openCatalog({ scope, keys }: McpServerMaterial, sealed: SealedMcpServer, policy: McpToolPolicyV1): McpCatalogV1 | null {
  const expected = { ...scope, catalogRevision: sealed.catalogRevision }
  try {
    // The server's setting alone cannot switch the approval check off: the sealed policy must agree.
    if (sealed.autoApproveToolChanges && policy.autoApproveToolChanges) return openMcpCatalog(keys.catalogKey, expected, sealed.catalog)
    const { approvedCatalogRef, approvedToolsDigest } = policy
    if (approvedCatalogRef === null || approvedToolsDigest === null) return null
    return openApprovedMcpCatalog(keys.catalogKey, { ...expected, approvedCatalogRef, approvedToolsDigest }, sealed.catalog)
  } catch {
    return null
  }
}

/** Opens the token state only to see whether it can renew itself; no token leaves this function. */
function readsRefreshToken({ scope, keys, stateKeyVersion, auth, serverUrl }: McpServerMaterial, sealed: SealedMcpServer): boolean | null {
  if (auth.kind !== 'oauth' || !sealed.tokenState || sealed.stateRevision === null) return null
  try {
    return openMcpTokenState(keys.stateKey, {
      ...scope, stateRevision: sealed.stateRevision, stateKeyVersion, issuer: auth.issuer, serverOrigin: mcpServerOrigin(serverUrl),
    }, sealed.tokenState).refreshToken !== null
  } catch {
    return null
  }
}

const nextRevision = (revision: string): string => (BigInt(revision) + 1n).toString()

/** The policy that follows `policyRevision`. */
export function sealNextMcpPolicy({ scope, keys, stateKeyVersion }: McpServerMaterial, policyRevision: string, policy: McpToolPolicyV1): McpObjectEnvelope {
  return sealMcpToolPolicy(keys.policyKey, { ...scope, policyRevision: nextRevision(policyRevision), stateKeyVersion }, policy)
}

/** Switching automatic approval off approves exactly `displayed`, the catalog on the member's screen. */
export function withAutoApproveToolChanges(policy: McpToolPolicyV1, autoApproveToolChanges: boolean, displayed: McpCatalogV1 | null): McpToolPolicyV1 {
  if (autoApproveToolChanges) return { ...policy, autoApproveToolChanges, approvedCatalogRef: null, approvedToolsDigest: null }
  if (!displayed) throw new Error('A tool catalog that did not open cannot be approved')
  return {
    ...policy, autoApproveToolChanges,
    approvedCatalogRef: displayed.catalogRef, approvedToolsDigest: mcpApprovedToolsDigest(displayed.tools),
  }
}

/** `access: null` returns the tool to the server's own hints. */
export function withToolClassification(policy: McpToolPolicyV1, tool: string, access: McpToolClassification | null): McpToolPolicyV1 {
  const others = policy.classifications.filter((item) => item.tool !== tool)
  const classifications = access === null ? others : [...others, { tool, access }]
  // Tool names are ASCII, so code unit order is the byte order the contract asks for.
  return { ...policy, classifications: classifications.sort((left, right) => left.tool < right.tool ? -1 : 1) }
}

/** The keyed name the audit log stores instead of the tool's name. */
export function mcpAuditToolRef({ scope, keys }: McpServerMaterial, tool: string): string {
  return mcpToolRef(keys.catalogKey, scope, tool)
}

/**
 * Publishes a proposal made for the current catalog. Its producer compared full definitions, so its
 * `change` marks and removed tools are final and the document is sealed unchanged as the next catalog.
 */
export function sealMcpProposalAsCatalog(
  material: McpServerMaterial, stored: McpCatalogV1, proposal: { baseCatalogRevision: string; proposal: McpObjectEnvelope },
): { catalogRef: string; catalog: McpObjectEnvelope; changes: McpCatalogChanges } {
  const { scope, keys } = material
  const next = openMcpCatalogProposal(keys.catalogKey, { ...scope, baseCatalogRevision: proposal.baseCatalogRevision }, proposal.proposal)
  const before = new Map(stored.tools.map((tool) => [tool.name, tool]))
  const changes: McpCatalogChanges = { added: [], changed: [], removed: [] }
  for (const tool of next.tools) {
    const known = before.get(tool.name)
    before.delete(tool.name)
    if (!known) changes.added.push(mcpAuditToolRef(material, tool.name))
    else if (isMarkedAsChanged(known, tool)) changes.changed.push(mcpAuditToolRef(material, tool.name))
  }
  for (const name of before.keys()) changes.removed.push(mcpAuditToolRef(material, name))
  return {
    catalogRef: next.catalogRef, changes,
    catalog: sealMcpCatalog(keys.catalogKey, { ...scope, catalogRevision: nextRevision(proposal.baseCatalogRevision) }, next),
  }
}

export interface McpCatalogDiff {
  next: McpCatalogV1
  added: McpCatalogTool[]
  changed: { before: McpCatalogTool; after: McpCatalogTool }[]
  removed: McpCatalogTool[]
}

/**
 * What a waiting proposal changes for a member. An Agent wrote the proposal, so its own marks are not
 * enough: a different visible title or description is a change too, even with an equal digest.
 */
export function openMcpCatalogDiff(
  { scope, keys }: McpServerMaterial, stored: McpCatalogV1, proposal: { baseCatalogRevision: string; proposal: McpObjectEnvelope },
): McpCatalogDiff {
  const next = openMcpCatalogProposal(keys.catalogKey, { ...scope, baseCatalogRevision: proposal.baseCatalogRevision }, proposal.proposal)
  const before = new Map(stored.tools.map((tool) => [tool.name, tool]))
  const diff: McpCatalogDiff = { next, added: [], changed: [], removed: [] }
  for (const tool of next.tools) {
    const known = before.get(tool.name)
    before.delete(tool.name)
    if (!known) diff.added.push(tool)
    else if (isMarkedAsChanged(known, tool) || known.title !== tool.title || known.description !== tool.description) diff.changed.push({ before: known, after: tool })
  }
  return { ...diff, removed: [...before.values()] }
}

/** The proposal unchanged as the next catalog, with a policy that accepts exactly that catalog. */
export function sealMcpCatalogApproval(
  material: McpServerMaterial, stored: { catalog: McpCatalogV1; policy: McpToolPolicyV1; policyRevision: string },
  proposal: { baseCatalogRevision: string; proposal: McpObjectEnvelope },
): { catalog: McpObjectEnvelope; catalogRef: string; policy: McpObjectEnvelope } {
  const { next } = openMcpCatalogDiff(material, stored.catalog, proposal)
  const { scope, keys } = material
  return {
    catalogRef: next.catalogRef,
    catalog: sealMcpCatalog(keys.catalogKey, { ...scope, catalogRevision: nextRevision(proposal.baseCatalogRevision) }, next),
    policy: sealNextMcpPolicy(material, stored.policyRevision, {
      ...stored.policy, approvedCatalogRef: next.catalogRef, approvedToolsDigest: mcpApprovedToolsDigest(next.tools),
    }),
  }
}

/** With an equal digest a new mark reports a false shortened text. A different reduction alone is no change. */
function isMarkedAsChanged(known: McpCatalogTool, tool: McpCatalogTool): boolean {
  return known.toolDigest !== tool.toolDigest || known.change?.kind !== tool.change?.kind || known.change?.at !== tool.change?.at
}

/** The member's classification, else the server's hints, as every Palladin client decides it. */
export function mcpToolAccessOf(tool: McpCatalogTool, classification: McpToolClassification | null): McpToolAccess {
  return mcpToolAccess(tool.annotations, classification)
}

/** The ASCII host of a server URL by the rules of the core, which refuse IP literals and local names; null when it refuses. */
export function mcpServerHost(url: string): string | null {
  try {
    return mcpServerOrigin(url).slice('https://'.length).replace(/:\d+$/, '')
  } catch {
    return null
  }
}
