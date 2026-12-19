import { describe, expect, it } from 'vitest'
import { MCP_SCOPE, mcpMemberSecret } from '../../test/mcp-fixture'
import { sealMcpGrantPackage, type McpGrantPackageInput } from './mcp-grant'

const { organizationId, vaultId, entryId } = MCP_SCOPE
const sealAt = (packageRevision: string, basis: McpGrantPackageInput['basis']) => () => sealMcpGrantPackage({
  organizationId, vaultId, server: { entryId, revision: '3', secret: mcpMemberSecret() }, grantId: '3a5e0000-0000-4000-8000-0000000000b1',
  packageRevision, basis,
} as unknown as McpGrantPackageInput)

describe('the basis of an MCP access package', () => {
  it('names a new Agent key and expiry only in the first package of a grant', () => {
    expect(sealAt('2', { kind: 'newDecision', expiresAt: null, scope: { kind: 'all' } })).toThrow('basis does not match its revision')
  })

  it('takes a later package only from the existing copy', () => {
    const copy = {} as never
    expect(sealAt('1', { kind: 'openedScope', copy })).toThrow('basis does not match its revision')
    expect(sealAt('1', { kind: 'rotatedScope', copy, previous: mcpMemberSecret() })).toThrow('basis does not match its revision')
    expect(sealAt('1', { kind: 'scopeChange', copy, scope: { kind: 'all' } })).toThrow('basis does not match its revision')
  })
})
