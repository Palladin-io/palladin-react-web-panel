import {
  encodeMemberSecret, fromBase64, mcpScopeIncludes, toBase64Url, openMcpGrantScope, sealMcpAccessPackage, sealMcpGrantScope, wipe,
  type McpAccessPackageV1, type McpGrantScopeV1, type McpObjectEnvelope, type McpScope, type McpToolAccess, type MemberSecretV1,
  type SecretKeyHandle, type VaultSigningKey,
} from '@palladin/crypto'
import { takeMcpServerMaterial, type McpEntryScope } from './mcp-server'

export type { McpGrantScopeV1, McpObjectEnvelope, McpScope }
export type McpScopeKind = McpScope['kind']

/** An Agent access package with the copy of its tool scope that members can open. */
export interface McpGrantPackage { package: McpAccessPackageV1; memberScope: McpObjectEnvelope }

export interface McpPackageEntry { entryId: string; revision: string; secret: MemberSecretV1 }

/** The Agent's authoritative encryption key, from the Agent directory or the dependents of the Entry. */
export interface McpPackageRecipient {
  agentId: string
  accessEpoch: number
  publicKey: string
  keySuiteId: string
  keyVersion: number
}

export interface McpGrantPackageInput {
  organizationId: string
  vaultId: string
  server: McpPackageEntry
  /** The current Key Entry of a server with an API key. */
  keyEntry?: McpPackageEntry
  grantId: string
  /** '1' for a new grant, else the current revision + 1. */
  packageRevision: string
  agent: McpPackageRecipient
  vaultSigning: VaultSigningKey
  /** The members' copy of the scope is sealed under the Vault key. */
  vaultKey: SecretKeyHandle
  /** From the member's own opened Vault key envelope. */
  vaultKeyVersion: number
  /**
   * Only a member's decision that creates access names a new Agent key, expiry and scope. Every later revision passes
   * the encrypted copy at the current package revision; the core opens it, keeps its Agent key, expiry and scope,
   * refuses another Agent key with `mcp-recipient-changed` and an expired grant with `mcp-grant-expired`, and returns
   * the next copy. A state key rotation passes the copy at the replaced version and `previous`, the verified current
   * server. Only `scopeChange`, a member's decision about an existing grant, names another scope.
   */
  basis: { kind: 'newDecision'; expiresAt: string | null; scope: McpScope } | { kind: 'openedScope'; copy: McpObjectEnvelope }
    | { kind: 'rotatedScope'; copy: McpObjectEnvelope; previous: MemberSecretV1 }
    | { kind: 'scopeChange'; copy: McpObjectEnvelope; scope: McpScope }
}

/** `YYYY-MM-DDTHH:MM:SSZ`, the only form an MCP document accepts. */
export function mcpInstant(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}Z`
}

export const MCP_RECIPIENT_CHANGED = 'mcp-recipient-changed'
export const MCP_GRANT_EXPIRED = 'mcp-grant-expired'

export function isMcpCryptoError(error: unknown, code: typeof MCP_RECIPIENT_CHANGED | typeof MCP_GRANT_EXPIRED): boolean {
  return error instanceof Error && error.message === code
}

/** Tool names are ASCII, so code unit order is the byte order the contract asks for. */
function canonicalScope(scope: McpScope): McpScope {
  return scope.kind === 'selected' ? { kind: scope.kind, tools: [...new Set(scope.tools)].sort() } : scope
}

/** Seals the package for the Agent and the members' copy of its scope at the same revision. */
export function sealMcpGrantPackage(input: McpGrantPackageInput): McpGrantPackage {
  const { organizationId, vaultId, server, keyEntry, grantId, packageRevision, agent, vaultSigning, vaultKey, vaultKeyVersion, basis } = input
  if (server.secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  if (server.secret.content.auth.kind === 'header' && keyEntry?.entryId !== server.secret.content.auth.keyEntryId) {
    throw new Error('The API key of this MCP server is missing')
  }
  // Only a member's decision may name an Agent key and expiry, and only for the first package of a grant.
  if ((basis.kind === 'newDecision') !== (packageRevision === '1')) throw new Error('MCP package basis does not match its revision')
  const scope: McpEntryScope = { organizationId, vaultId, entryId: server.entryId }
  const encoded: Uint8Array[] = []
  const encode = (secret: MemberSecretV1) => {
    const bytes = encodeMemberSecret(secret)
    encoded.push(bytes)
    return bytes
  }
  const material = takeMcpServerMaterial(server.secret, scope)
  // The device clock decides expiry; a time from the server could keep an ended grant alive.
  const now = mcpInstant(new Date())
  try {
    const sealed = sealMcpAccessPackage({
      ...scope, grantId, agentId: agent.agentId, agentAccessEpoch: agent.accessEpoch, packageRevision,
      mcpRevision: server.revision, encodedMemberSecret: encode(server.secret),
      ...(keyEntry ? { keyEntry: { entryId: keyEntry.entryId, entryRevision: keyEntry.revision, encodedMemberSecret: encode(keyEntry.secret) } } : {}),
      recipientAgentKey: { keySuiteId: agent.keySuiteId, keyVersion: agent.keyVersion, publicKey: fromBase64(agent.publicKey) },
      vaultSigningPublication: vaultSigning.publication, vaultSigningPrivateKey: vaultSigning.privateKey,
      basis: basis.kind === 'newDecision' ? { kind: 'newDecision', scope: canonicalScope(basis.scope) }
        : basis.kind === 'openedScope' ? { kind: 'openedScope', copy: basis.copy, vaultKey, vaultKeyVersion, now }
        : basis.kind === 'rotatedScope' ? { kind: 'rotatedScope', copy: basis.copy, vaultKey, vaultKeyVersion, previous: encode(basis.previous), now }
        : { kind: 'scopeChange', copy: basis.copy, vaultKey, vaultKeyVersion, scope: canonicalScope(basis.scope), now },
    })
    if (basis.kind !== 'newDecision') {
      if (!sealed.memberScope) throw new Error('The core returned no members\' copy')
      return { package: sealed.package, memberScope: sealed.memberScope }
    }
    return {
      package: sealed.package,
      memberScope: sealMcpGrantScope(vaultKey, { ...scope, grantId, packageRevision, vaultKeyVersion }, {
        scope: canonicalScope(basis.scope), stateKeyVersion: material.stateKeyVersion, expiresAt: basis.expiresAt,
        recipient: { agentId: agent.agentId, agentAccessEpoch: agent.accessEpoch, agentKeyVersion: agent.keyVersion, keySuiteId: agent.keySuiteId, publicKey: toBase64Url(fromBase64(agent.publicKey)) },
      }),
    }
  } finally {
    material.release()
    for (const bytes of encoded) wipe(bytes)
  }
}

export interface McpMemberScopeContext extends McpEntryScope {
  grantId: string
  packageRevision: string
  /** From the member's own opened Vault key envelope, never from the copy or the response next to it. */
  vaultKeyVersion: number
  /** `stateKey.version` of the opened MemberSecret. */
  stateKeyVersion: number
}

/** The members' copy of one grant: scope, the Agent key that was granted and the expiry. */
export function openMcpMemberScope(vaultKey: SecretKeyHandle, context: McpMemberScopeContext, envelope: McpObjectEnvelope): McpGrantScopeV1 {
  return openMcpGrantScope(vaultKey, context, envelope)
}

export function scopeOfCopy(copy: McpGrantScopeV1): McpScope {
  return copy.kind === 'selected' ? { kind: copy.kind, tools: copy.tools } : { kind: copy.kind }
}

export function mcpScopeCovers(scope: McpScope, tool: { name: string; access: McpToolAccess }): boolean {
  return mcpScopeIncludes(scope, tool.name, tool.access)
}
