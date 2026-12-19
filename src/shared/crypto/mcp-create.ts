import {
  encodeMemberSecret, generateMcpKeys, mcpResourceMatches, mcpCatalogRef, mcpServerOrigin, mcpToolAccess, mcpToolDigest, openMcpTokenState, parsePublicAssetIconReference,
  sealMcpCatalog, sealMcpTokenState, sealMcpToolPolicy, type McpAuth, type McpTokenStateV1, type MemberSecretV1,
} from '@palladin/crypto'
import type { CustomField } from '../../features/vaults/types'
import { ENTRY_TYPE_KEY } from '../types/entry-type'
import { canonicalCustomFields, toMemberSecret } from './entry-draft'
import { mcpServerHost, takeMcpServerMaterial, type McpCatalogTool, type McpEntryScope, type McpObjectEnvelope, type McpToolAccess } from './mcp-server'

/** The plaintext of an MCP submission (`palladin.agent-submission-payload.v3`); the core checked it when it was opened. */
export interface McpSubmissionPayload {
  label: string
  description?: string
  content: {
    server: { url: string; host: string }
    auth: Extract<McpAuth, { kind: 'oauth' }> | Omit<Extract<McpAuth, { kind: 'header' }>, 'keyEntryId'>
    extraHeaders: { name: string; value: string }[]
    apiKey?: { value: string }
    tokenState?: McpTokenStateV1
    catalog: { protocolVersion: string; tools: McpSubmittedTool[]; skippedToolCount: number }
  }
}

/** A submitted tool has no digest or change mark: the Agent has no catalog key. */
export type McpSubmittedTool = Omit<McpCatalogTool, 'toolDigest' | 'change'>

const MCP_SUBMISSION_SCHEMA = 'palladin.agent-submission-payload.v3'

export function asMcpSubmission(payload: { schema: string; identity: Record<string, unknown> }): McpSubmissionPayload | null {
  return payload.schema === MCP_SUBMISSION_SCHEMA && payload.identity.entryType === 5 ? payload as unknown as McpSubmissionPayload : null
}

/** The server's own hints: a submitted server has no member classification yet. */
export function submittedToolAccess(tool: McpSubmittedTool): McpToolAccess {
  return mcpToolAccess(tool.annotations, null)
}

/** The Key Entry for a submitted API key. Agents reach the key only through the server. */
export function newMcpKeySecret(label: string, value: string): MemberSecretV1 {
  return toMemberSecret({
    label, agentLabel: label, type: ENTRY_TYPE_KEY,
    payload: { type: ENTRY_TYPE_KEY, value, fields: [] }, policy: { discoverable: false, fields: {} },
  })
}

/** A new MCP MemberSecret with fresh state, catalog and policy keys. */
export function newMcpServerSecret(
  { label, description, content }: Pick<McpSubmissionPayload, 'label' | 'description'> & { content: Pick<McpSubmissionPayload['content'], 'server' | 'auth' | 'extraHeaders'> },
  options: { iconReference?: string; keyEntryId?: string },
): MemberSecretV1 {
  const { server, auth, extraHeaders } = content
  // A token issued for another service would reach this server; the rule is the core's, as for every reader.
  if (auth.kind === 'oauth' && !mcpResourceMatches(server, auth.resource)) throw new Error('mcp-resource-mismatch')
  if (auth.kind === 'header' && !options.keyEntryId) throw new Error('The API key of this MCP server is missing')
  const name = label.trim().normalize('NFC')
  return {
    schema: 'palladin.member-secret.v1', entryType: 'mcp', memberLabel: name, agentLabel: name, discoverable: true,
    description: description?.normalize('NFC') ?? null, icon: parsePublicAssetIconReference(options.iconReference) ?? null, color: null,
    agentFieldAccess: {
      memberLabel: 'never', agentLabel: 'discovery', description: 'never', icon: 'never', color: 'never', entryType: 'discovery', notes: 'never',
      'mcp.host': 'discovery', 'mcp.authKind': 'discovery', 'mcp.catalogKey': 'discovery', 'mcp.connection': 'onGrantRuntime',
    },
    content: {
      server, auth: auth.kind === 'header' ? { ...auth, keyEntryId: options.keyEntryId! } : auth, extraHeaders,
      ...generateMcpKeys(), signInEntryId: null, notes: null, customFields: [],
    },
  }
}

export interface NewMcpObjects {
  catalog: McpObjectEnvelope
  catalogRef: string
  policy: McpObjectEnvelope
  tokenState?: McpObjectEnvelope
}

/** The first catalog, default policy and token state of a new server, all at revision 1. */
export function sealNewMcpObjects(
  secret: MemberSecretV1, scope: McpEntryScope, content: Pick<McpSubmissionPayload['content'], 'catalog' | 'tokenState'>,
): NewMcpObjects {
  const { keys, auth, serverUrl, stateKeyVersion, release } = takeMcpServerMaterial(secret, scope)
  try {
    const tools = content.catalog.tools.map((tool): McpCatalogTool => ({ ...tool, toolDigest: mcpToolDigest(keys.catalogKey, scope, tool), change: null }))
    const catalogRef = mcpCatalogRef(keys.catalogKey, scope, tools)
    const objects: NewMcpObjects = {
      catalogRef,
      catalog: sealMcpCatalog(keys.catalogKey, { ...scope, catalogRevision: '1' }, {
        schema: 'palladin.mcp-catalog.v1', catalogRef, protocolVersion: content.catalog.protocolVersion, tools,
        skippedToolCount: content.catalog.skippedToolCount, removedTools: [],
      }),
      policy: sealMcpToolPolicy(keys.policyKey, { ...scope, policyRevision: '1', stateKeyVersion }, {
        schema: 'palladin.mcp-tool-policy.v1', autoApproveToolChanges: true, agentsCanReconnect: true,
        approvedCatalogRef: null, approvedToolsDigest: null, classifications: [],
      }),
    }
    if (auth.kind !== 'oauth' || !content.tokenState) return objects
    const tokenState = sealMcpTokenState(keys.stateKey, { ...scope, stateRevision: '1', stateKeyVersion }, content.tokenState)
    // Proves that the Agent's tokens belong to the issuer and the server the member has just approved.
    openMcpTokenState(keys.stateKey, {
      ...scope, stateRevision: '1', stateKeyVersion, issuer: auth.issuer, serverOrigin: mcpServerOrigin(serverUrl),
    }, tokenState)
    return { ...objects, tokenState }
  } finally {
    release()
  }
}

/** The configuration of a server as it leaves this device in an export: no state, catalog or policy key. */
export interface McpServerConfig {
  server: { url: string; host: string }
  /** The Key Entry is absent when it is not a part of the same file. */
  auth: Extract<McpAuth, { kind: 'oauth' }> | (Omit<Extract<McpAuth, { kind: 'header' }>, 'keyEntryId'> & { keyEntryId?: string })
  extraHeaders: { name: string; value: string }[]
  signInEntryId?: string
}

export function mcpServerConfig(secret: MemberSecretV1): McpServerConfig {
  if (secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { server, auth, extraHeaders, signInEntryId } = secret.content
  return { server: { ...server }, auth: { ...auth }, extraHeaders: extraHeaders.map((header) => ({ ...header })), ...(signInEntryId ? { signInEntryId } : {}) }
}

/** A server from a file with fresh keys. Throws when the canonical MemberSecret does not allow it. */
export function importedMcpServerSecret(entry: {
  label: string
  description?: string
  icon?: string
  color?: string
  notes?: string
  fields?: CustomField[]
  /** False keeps a server that was hidden from Agents hidden. */
  discoverable?: boolean
  config: McpServerConfig
}): MemberSecretV1 {
  const { label, description, icon, color, notes, fields, discoverable = true } = entry
  // A file cannot vouch for an account or a registered client; the first sign-in sets them.
  const config: McpServerConfig = entry.config.auth.kind === 'oauth'
    ? { ...entry.config, auth: { ...entry.config.auth, subject: null, accountLabel: null, preRegisteredClient: null } } : entry.config
  const keyEntryId = config.auth.kind === 'header' ? config.auth.keyEntryId : undefined
  const secret = newMcpServerSecret({ label, description, content: config }, { keyEntryId })
  if (secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const customFields = canonicalCustomFields(fields)
  const imported: MemberSecretV1 = {
    ...secret, icon: entryIcon(icon ?? null), color: color ?? null, discoverable, agentLabel: discoverable ? secret.agentLabel : null,
    agentFieldAccess: { ...(discoverable ? secret.agentFieldAccess : hiddenFromAgents(secret.agentFieldAccess)), ...Object.fromEntries(customFields.map(({ id }) => [id, 'never' as const])) },
    content: { ...secret.content, signInEntryId: config.signInEntryId ?? null, notes: notes?.normalize('NFC') ?? null, customFields },
  }
  encodeMemberSecret(imported)
  return imported
}

function hiddenFromAgents(access: MemberSecretV1['agentFieldAccess']): MemberSecretV1['agentFieldAccess'] {
  return Object.fromEntries(Object.entries(access).map(([field, value]) => [field, value === 'discovery' ? 'never' : value]))
}

/** The catalog of a server that nobody has connected to yet. The format requires a version, so it names the one clients try first. */
export const EMPTY_MCP_CATALOG: McpSubmissionPayload['content']['catalog'] = { protocolVersion: '2026-07-28', tools: [], skippedToolCount: 0 }

/** The parts of a saved server that change without a new sign-in. */
export interface McpServerEdit {
  label: string
  description: string
  /** Undefined leaves the saved icon and colour. */
  icon?: { reference: string | null; color: string | null }
  /** Only for a server with an API key. */
  header?: { url: string; headerName: string; keyEntryId: string }
  /** The member's answer about extra headers when the server moves to another origin; their values can be secrets. */
  extraHeaders?: 'keep' | 'remove'
}

/** The server would move to another origin with extra headers the member has not decided about. */
export class McpExtraHeadersUndecidedError extends Error {
  constructor() {
    super('The extra headers of this server need a decision')
    this.name = 'McpExtraHeadersUndecidedError'
  }
}

/** What an edit form needs from a saved server; the address can hold private parameters, so it is read only for editing. */
export interface McpServerConnection {
  url: string
  host: string
  authKind: McpAuth['kind']
  headerName: string | null
  keyEntryId: string | null
  extraHeaderNames: string[]
}

export function mcpServerConnection(secret: MemberSecretV1): McpServerConnection {
  if (secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { server, auth, extraHeaders } = secret.content
  return {
    extraHeaderNames: extraHeaders.map(({ name }) => name), url: server.url, host: server.host, authKind: auth.kind,
    headerName: auth.kind === 'header' ? auth.headerName : null, keyEntryId: auth.kind === 'header' ? auth.keyEntryId : null,
  }
}

/** The next MemberSecret with the same state, catalog and policy keys. */
export function editMcpServerSecret(secret: MemberSecretV1, { label, description, icon, header, extraHeaders }: McpServerEdit): MemberSecretV1 {
  if (secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const name = label.trim().normalize('NFC')
  const { content } = secret
  let connection = { server: content.server, auth: content.auth, extraHeaders: content.extraHeaders }
  if (header) {
    if (content.auth.kind !== 'header') throw new Error('A new sign-in is needed to change this server')
    const host = mcpServerHost(header.url)
    if (!host) throw new Error('The MCP server address is not allowed')
    const changesOrigin = mcpServerOrigin(header.url) !== mcpServerOrigin(content.server.url)
    if (changesOrigin && content.extraHeaders.length > 0 && !extraHeaders) throw new McpExtraHeadersUndecidedError()
    const isSameHeader = header.headerName.toLowerCase() === content.auth.headerName.toLowerCase()
    connection = {
      server: { url: header.url, host },
      extraHeaders: changesOrigin && extraHeaders === 'remove' ? [] : content.extraHeaders,
      // A scheme such as `Bearer ` belongs to the header it was entered for.
      auth: { ...content.auth, headerName: header.headerName, keyEntryId: header.keyEntryId, prefix: isSameHeader ? content.auth.prefix : '' },
    }
  }
  return {
    ...secret, memberLabel: name, agentLabel: secret.discoverable ? name : null, description: description.trim().normalize('NFC') || null,
    ...(icon ? { icon: entryIcon(icon.reference), color: icon.color } : {}), content: { ...content, ...connection },
  }
}

function entryIcon(reference: string | null): MemberSecretV1['icon'] {
  if (!reference) return null
  if (reference.startsWith('vault-asset:')) return { kind: 'encryptedAsset', assetId: reference.slice('vault-asset:'.length) }
  return parsePublicAssetIconReference(reference) ?? { kind: 'glyph', value: reference.replace(/^builtin:/, '') }
}
