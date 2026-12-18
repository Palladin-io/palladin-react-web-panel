import {
  encodeMemberSecret, generateMcpKeys, mcpCheckMemberSecretSuccessor, mcpKeyHandles, mcpServerOrigin, wipe, openMcpTokenState, openMcpToolPolicy, sealMcpTokenState, sealMcpToolPolicy,
  type McpEntryScope, type McpObjectEnvelope, type MemberSecretV1,
} from '@palladin/crypto'
import { releaseKey } from './key-lifetime'

export interface McpRotationInput {
  previous: MemberSecretV1
  scope: McpEntryScope
  policyRevision: string
  policy: McpObjectEnvelope
  /** The stored token state under a lease, when there is one. */
  state?: { stateRevision: string; tokenState: McpObjectEnvelope }
}

export interface McpRotatedServer {
  secret: MemberSecretV1
  newStateKeyVersion: number
  /** The same policy under the new policy key, as the next revision. */
  policy: McpObjectEnvelope
  /** The same tokens under the new state key, as the next state revision. */
  tokenState?: McpObjectEnvelope
}

/**
 * New state and policy keys, one version higher, for a server whose access ended: a former Agent can read neither
 * later states nor the policy. The catalog key stays, because every Agent with discovery knows it anyway.
 */
export function rotateMcpServerKeys({ previous, scope, policyRevision, policy, state }: McpRotationInput): McpRotatedServer {
  if (previous.entryType !== 'mcp') throw new Error('Entry is not an MCP server')
  const { content } = previous
  const version = content.stateKey.version
  const fresh = generateMcpKeys()
  const secret: MemberSecretV1 = {
    ...previous,
    content: { ...content, stateKey: { version: version + 1, value: fresh.stateKey.value }, policyKey: { value: fresh.policyKey.value } },
  }
  const before = mcpKeyHandles(content)
  const after = secret.entryType === 'mcp' ? mcpKeyHandles(secret.content) : null
  try {
    const openedPolicy = openMcpToolPolicy(before.policyKey, { ...scope, policyRevision, stateKeyVersion: version }, policy)
    const nextPolicy = sealMcpToolPolicy(after!.policyKey, {
      ...scope, policyRevision: (BigInt(policyRevision) + 1n).toString(), stateKeyVersion: version + 1,
    }, openedPolicy)
    if (!state) return { secret, newStateKeyVersion: version + 1, policy: nextPolicy }
    if (content.auth.kind !== 'oauth') throw new Error('Only a server with a sign-in has a token state')
    const tokens = openMcpTokenState(before.stateKey, {
      ...scope, stateRevision: state.stateRevision, stateKeyVersion: version, issuer: content.auth.issuer, serverOrigin: mcpServerOrigin(content.server.url),
    }, state.tokenState)
    const tokenState = sealMcpTokenState(after!.stateKey, {
      ...scope, stateRevision: (BigInt(state.stateRevision) + 1n).toString(), stateKeyVersion: version + 1,
    }, tokens)
    return { secret, newStateKeyVersion: version + 1, policy: nextPolicy, tokenState }
  } finally {
    for (const key of [...Object.values(before), ...Object.values(after ?? {})]) releaseKey(key)
  }
}

/**
 * Before any new revision of an MCP server is sealed: its keys change only through one state key rotation. `previous`
 * is the current revision, never one below this device's floor. Throws `mcp-keys-changed`.
 */
export function assertMcpSuccessor(previous: MemberSecretV1, next: MemberSecretV1): void {
  if (previous.entryType !== 'mcp' && next.entryType !== 'mcp') return
  const encoded = [encodeMemberSecret(previous), encodeMemberSecret(next)] as const
  try {
    mcpCheckMemberSecretSuccessor(...encoded)
  } finally {
    encoded.forEach(wipe)
  }
}
