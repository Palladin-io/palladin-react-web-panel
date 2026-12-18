import { describe, expect, it } from 'vitest'
import { mcpKeyHandles, openMcpTokenState, openMcpToolPolicy } from '@palladin/crypto'
import { MCP_SCOPE, mcpMemberSecret, mcpVector } from '../../test/mcp-fixture'
import { assertMcpSuccessor, rotateMcpServerKeys } from './mcp-rotation'

const policy = mcpVector('policy')
const state = mcpVector('token-state')

describe('rotating the keys of an MCP server', () => {
  it('changes the state and policy keys together and keeps the catalog key', () => {
    const previous = mcpMemberSecret()
    const rotated = rotateMcpServerKeys({ previous, scope: MCP_SCOPE, policyRevision: policy.context.revision, policy: policy.envelope,
      state: { stateRevision: state.context.revision, tokenState: state.envelope } })
    if (rotated.secret.entryType !== 'mcp' || previous.entryType !== 'mcp') throw new Error('MCP server expected')
    const { content } = rotated.secret
    expect(content.stateKey.version).toBe(previous.content.stateKey.version + 1)
    expect(rotated.newStateKeyVersion).toBe(content.stateKey.version)
    expect(content.stateKey.value).not.toBe(previous.content.stateKey.value)
    expect(content.policyKey.value).not.toBe(previous.content.policyKey.value)
    expect(content.catalogKey).toEqual(previous.content.catalogKey)

    const [before, after] = [mcpKeyHandles(previous.content), mcpKeyHandles(content)]
    const nextPolicy = { ...MCP_SCOPE, policyRevision: String(BigInt(policy.context.revision) + 1n), stateKeyVersion: content.stateKey.version }
    expect(openMcpToolPolicy(after.policyKey, nextPolicy, rotated.policy))
      .toEqual(openMcpToolPolicy(before.policyKey, { ...MCP_SCOPE, policyRevision: policy.context.revision, stateKeyVersion: 1 }, policy.envelope))
    expect(() => openMcpToolPolicy(before.policyKey, { ...nextPolicy, stateKeyVersion: 1 }, rotated.policy)).toThrow()
    const auth = previous.content.auth
    if (auth.kind !== 'oauth') throw new Error('OAuth expected')
    const nextState = { ...MCP_SCOPE, stateRevision: String(BigInt(state.context.revision) + 1n), stateKeyVersion: content.stateKey.version,
      issuer: auth.issuer, serverOrigin: 'https://mcp.example.com' }
    expect(openMcpTokenState(after.stateKey, nextState, rotated.tokenState!)).toMatchObject({ refreshToken: 'synthetic-refresh-token' })
  })

  it('needs no lease without a token state', () => {
    const rotated = rotateMcpServerKeys({ previous: mcpMemberSecret('header'), scope: MCP_SCOPE, policyRevision: policy.context.revision, policy: policy.envelope })
    expect(rotated.tokenState).toBeUndefined()
  })

  it('accepts only an unchanged key set or exactly one rotation as the next revision', () => {
    const previous = mcpMemberSecret()
    if (previous.entryType !== 'mcp') throw new Error('MCP server expected')
    const rotate = () => rotateMcpServerKeys({ previous, scope: MCP_SCOPE, policyRevision: policy.context.revision, policy: policy.envelope }).secret
    expect(() => assertMcpSuccessor(previous, { ...previous, memberLabel: 'Renamed' })).not.toThrow()
    expect(() => assertMcpSuccessor(previous, rotate())).not.toThrow()
    const swapped = rotate()
    if (swapped.entryType !== 'mcp') throw new Error('MCP server expected')
    const skipped = { ...swapped, content: { ...swapped.content, stateKey: { ...swapped.content.stateKey, version: previous.content.stateKey.version + 2 } } }
    expect(() => assertMcpSuccessor(previous, skipped)).toThrow('mcp-keys-changed')
    expect(() => assertMcpSuccessor(previous, { ...previous, content: { ...previous.content, policyKey: swapped.content.policyKey } })).toThrow('mcp-keys-changed')
    expect(() => assertMcpSuccessor(previous, { ...swapped, content: { ...swapped.content, catalogKey: swapped.content.policyKey } })).toThrow('mcp-keys-changed')
  })
})
