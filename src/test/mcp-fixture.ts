import type { MemberSecretV1 } from '@palladin/crypto'
import fixtureJson from '../shared/crypto/fixtures/mcp-access-v1/fixture.json'
import type { McpEntryScope, McpObjectEnvelope } from '../shared/crypto/mcp-server'

/** Vendored mcp-access v1 vectors with the types the tests need. */
export interface McpObjectVector {
  name: string
  purpose: string
  context: McpEntryScope & { revision: string; keyVersion?: number }
  envelope: McpObjectEnvelope
  approved?: { catalogRef: string; toolsDigest: string }
  issuer?: string
  serverOrigin?: string
  fill?: unknown
}

type McpMemberSecret = Extract<MemberSecretV1, { entryType: 'mcp' }>

const fixture = fixtureJson as unknown as {
  entry: { memberSecrets: Record<'oauth' | 'header', McpMemberSecret> & { key: MemberSecretV1 } }
  objects: { positive: McpObjectVector[]; negative: McpObjectVector[] }
}

export const MCP_SCOPE: McpEntryScope = {
  organizationId: fixtureJson.ids.organizationId, vaultId: fixtureJson.ids.vaultId, entryId: fixtureJson.ids.entryId,
}
export const MCP_KEY_ENTRY_ID = fixtureJson.ids.keyEntryId
export const MCP_SIGN_IN_ENTRY_ID = fixtureJson.ids.signInEntryId
export const mcpNegativeVectors = fixture.objects.negative

export function mcpVector(name: string): McpObjectVector {
  const vector = fixture.objects.positive.find((item) => item.name === name)
  if (!vector) throw new Error(`Unknown MCP vector ${name}`)
  return vector
}

/** A fresh copy per call, as every open returns its own plaintext. */
export function mcpMemberSecret(kind: 'oauth' | 'header' = 'oauth', stateKeyVersion = 1): McpMemberSecret {
  const secret = structuredClone(fixture.entry.memberSecrets[kind])
  secret.content.stateKey.version = stateKeyVersion
  return secret
}

/** The Key Entry of the server with an API key. */
export const mcpKeySecret = (): MemberSecretV1 => structuredClone(fixture.entry.memberSecrets.key)

/** Every key value and token of the vectors; none may reach a view, a request or a log. */
export const MCP_SECRET_VALUES = [
  ...(['stateKey', 'catalogKey', 'policyKey'] as const).map((key) => fixture.entry.memberSecrets.oauth.content[key].value),
  'synthetic-access-token', 'synthetic-refresh-token',
]
