import {
  encodeMemberSecret, fromBase64, mcpScopeIncludes, openMcpGrantScope, sealMcpAccessPackage, sealMcpGrantScope, wipe,
  type McpAccessPackageV1, type McpObjectEnvelope, type McpScope, type McpToolAccess, type MemberSecretV1, type VaultSigningKey,
} from '@palladin/crypto'
import { takeMcpServerMaterial, type McpEntryScope, type McpServerMaterial } from './mcp-server'

export type { McpScope }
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
  toolScope: McpScope
  vaultSigning: VaultSigningKey
}

/** Tool names are ASCII, so code unit order is the byte order the contract asks for. */
function canonicalScope(scope: McpScope): McpScope {
  return scope.kind === 'selected' ? { kind: scope.kind, tools: [...new Set(scope.tools)].sort() } : scope
}

/** Seals the package for the Agent and the member copy of its scope at the same revision. */
export function sealMcpGrantPackage(input: McpGrantPackageInput): McpGrantPackage {
  const { organizationId, vaultId, server, keyEntry, grantId, packageRevision, agent, vaultSigning } = input
  const toolScope = canonicalScope(input.toolScope)
  if (server.secret.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  if (server.secret.content.auth.kind === 'header' && keyEntry?.entryId !== server.secret.content.auth.keyEntryId) {
    throw new Error('The API key of this MCP server is missing')
  }
  const scope: McpEntryScope = { organizationId, vaultId, entryId: server.entryId }
  const encoded: Uint8Array[] = []
  const encode = (secret: MemberSecretV1) => {
    const bytes = encodeMemberSecret(secret)
    encoded.push(bytes)
    return bytes
  }
  const material = takeMcpServerMaterial(server.secret, scope)
  try {
    return {
      package: sealMcpAccessPackage({
        ...scope, grantId, agentId: agent.agentId, agentAccessEpoch: agent.accessEpoch, packageRevision, scope: toolScope,
        mcpRevision: server.revision, encodedMemberSecret: encode(server.secret),
        ...(keyEntry ? { keyEntry: { entryId: keyEntry.entryId, entryRevision: keyEntry.revision, encodedMemberSecret: encode(keyEntry.secret) } } : {}),
        recipientAgentKey: { keySuiteId: agent.keySuiteId, keyVersion: agent.keyVersion, publicKey: fromBase64(agent.publicKey) },
        vaultSigningPublication: vaultSigning.publication, vaultSigningPrivateKey: vaultSigning.privateKey,
      }),
      memberScope: sealMcpGrantScope(material.keys.policyKey,
        { ...scope, grantId, packageRevision, stateKeyVersion: material.stateKeyVersion },
        { schema: 'palladin.mcp-grant-scope.v1', ...toolScope }),
    }
  } finally {
    material.release()
    for (const bytes of encoded) wipe(bytes)
  }
}

/** The tool scope of one grant; the grant and the revision are bound into the envelope. */
export function openMcpMemberScope(
  { scope, keys, stateKeyVersion }: McpServerMaterial, grantId: string, packageRevision: string, envelope: McpObjectEnvelope,
): McpScope {
  const opened = openMcpGrantScope(keys.policyKey, { ...scope, grantId, packageRevision, stateKeyVersion }, envelope)
  return opened.kind === 'selected' ? { kind: opened.kind, tools: opened.tools } : { kind: opened.kind }
}

export function mcpScopeCovers(scope: McpScope, tool: { name: string; access: McpToolAccess }): boolean {
  return mcpScopeIncludes(scope, tool.name, tool.access)
}
