import { afterEach, describe, expect, it } from 'vitest'
import { mcpToolRef, openMcpCatalog, openMcpToolPolicy, reduceMcpCatalog, sealMcpToolPolicy, sealMcpCatalogProposal, type McpCatalogTool } from '@palladin/crypto'
import { fromMemberSecret } from './entry-draft'
import { isFreed } from '../../test/test-keys'
import { MCP_SCOPE, MCP_SECRET_VALUES, mcpMemberSecret, mcpNegativeVectors, mcpVector } from '../../test/mcp-fixture'
import {
  mcpAuditToolRef, mcpToolAccessOf, openMcpServerObjects, sealMcpProposalAsCatalog, sealNextMcpPolicy, takeMcpServerMaterial,
  withAutoApproveToolChanges, withToolClassification, type McpServerMaterial, type SealedMcpServer,
} from './mcp-server'

const opened: McpServerMaterial[] = []
function material(kind: 'oauth' | 'header' = 'oauth', stateKeyVersion = 1, scope = MCP_SCOPE): McpServerMaterial {
  const result = takeMcpServerMaterial(mcpMemberSecret(kind, stateKeyVersion), scope)
  opened.push(result)
  return result
}
afterEach(() => { for (const item of opened.splice(0)) item.release() })

/** The server as a member in approval mode sees it. */
const sealed = (patch: Partial<SealedMcpServer> = {}): SealedMcpServer => ({
  autoApproveToolChanges: false,
  policyRevision: mcpVector('policy').context.revision, policy: mcpVector('policy').envelope,
  catalogRevision: mcpVector('catalog').context.revision, catalog: mcpVector('catalog').envelope,
  stateRevision: mcpVector('token-state').context.revision, tokenState: mcpVector('token-state').envelope,
  ...patch,
})

describe('MCP server material', () => {
  it('holds the keys only as handles and frees them on release', () => {
    const result = material()
    const text = JSON.stringify({ ...result, keys: Object.values(result.keys).map(String) })
    for (const value of MCP_SECRET_VALUES) expect(text).not.toContain(value)
    result.release()
    expect(Object.values(result.keys).every(isFreed)).toBe(true)
    expect(() => result.release()).not.toThrow()
  })

  it('refuses a secret of another Entry type', () => {
    expect(() => takeMcpServerMaterial({ entryType: 'key' } as never, MCP_SCOPE)).toThrow('not an MCP server')
  })

  it('never becomes a generic Entry view', () => {
    expect(() => fromMemberSecret(mcpMemberSecret())).toThrow('no generic Entry view')
  })
})

describe('opening the objects of an MCP server', () => {
  it('opens the contract vectors and returns no token', () => {
    const result = openMcpServerObjects(material(), sealed())
    expect(result.policy).toEqual((mcpVector('policy') as unknown as { document: unknown }).document)
    expect(result.catalog).toEqual((mcpVector('catalog') as unknown as { document: unknown }).document)
    expect(result.autoRefresh).toBe(true)
    for (const value of MCP_SECRET_VALUES) expect(JSON.stringify(result)).not.toContain(value)
  })

  it('tells a session without a refresh token from a missing or unreadable state', () => {
    const rotated = mcpVector('token-state-rotated-key-version')
    const policy = mcpVector('policy-rotated-key-version')
    const rotatedServer = sealed({ policyRevision: policy.context.revision, policy: policy.envelope,
      stateRevision: rotated.context.revision, tokenState: rotated.envelope })
    expect(openMcpServerObjects(material('oauth', 2), rotatedServer).autoRefresh).toBe(false)
    expect(openMcpServerObjects(material(), sealed({ tokenState: null })).autoRefresh).toBeNull()
    expect(openMcpServerObjects(material(), sealed({ stateRevision: '8' })).autoRefresh).toBeNull()
    expect(openMcpServerObjects(material('header'), sealed()).autoRefresh).toBeNull()
  })

  it('checks the approval although the server reports automatic mode', () => {
    const forged = mcpNegativeVectors.find(({ name }) => name === 'shortened-text-forged-after-approval')!
    const server = sealed({ catalog: forged.envelope, catalogRevision: forged.context.revision })
    expect(openMcpServerObjects(material(), server).catalog).toBeNull()
    expect(openMcpServerObjects(material(), { ...server, autoApproveToolChanges: true }).catalog).toBeNull()
  })

  it('shows no tools when the server switches approval on without a sealed approval', () => {
    const automatic = mcpVector('policy-automatic')
    const server = sealed({ policyRevision: automatic.context.revision, policy: automatic.envelope })
    expect(openMcpServerObjects(material(), server).catalog).toBeNull()
    expect(openMcpServerObjects(material(), { ...server, autoApproveToolChanges: true }).catalog).not.toBeNull()
  })

  const bindings = mcpNegativeVectors.filter(({ purpose, fill }) => !fill && ['mcpToolPolicy', 'mcpCatalog', 'mcpTokenState'].includes(purpose))
  it.each(bindings.map((vector) => [vector.name, vector] as const))('rejects %s', (_name, vector) => {
    const { organizationId, vaultId, entryId, revision, keyVersion = 1 } = vector.context
    const secret = mcpMemberSecret('oauth', keyVersion)
    if (secret.content.auth.kind === 'oauth' && vector.issuer) secret.content.auth.issuer = vector.issuer
    if (vector.serverOrigin) secret.content.server.url = `${vector.serverOrigin}/mcp`
    const keys = takeMcpServerMaterial(secret, { organizationId, vaultId, entryId })
    opened.push(keys)
    const policy = mcpVector(keyVersion === 2 ? 'policy-rotated-key-version' : 'policy')
    // An approval vector names the catalog the member approved; the policy states exactly that.
    const approvedPolicy = vector.approved ? sealMcpToolPolicy(keys.keys.policyKey, { ...MCP_SCOPE, policyRevision: policy.context.revision, stateKeyVersion: keyVersion }, {
      ...openMcpToolPolicy(keys.keys.policyKey, { ...MCP_SCOPE, policyRevision: policy.context.revision, stateKeyVersion: keyVersion }, policy.envelope),
      autoApproveToolChanges: false, approvedCatalogRef: vector.approved.catalogRef, approvedToolsDigest: vector.approved.toolsDigest,
    }) : policy.envelope
    const open = (patch: Partial<SealedMcpServer>) =>
      openMcpServerObjects(keys, sealed({ policy: approvedPolicy, policyRevision: policy.context.revision, ...patch }))
    if (vector.purpose === 'mcpToolPolicy') {
      expect(() => open({ policy: vector.envelope, policyRevision: revision })).toThrow()
      return
    }
    const patch = vector.purpose === 'mcpCatalog'
      ? { catalog: vector.envelope, catalogRevision: revision }
      : { tokenState: vector.envelope, stateRevision: revision }
    if ([organizationId, vaultId, entryId].join() !== Object.values(MCP_SCOPE).join()) {
      expect(() => open(patch)).toThrow()
      return
    }
    const result = open(patch)
    expect(vector.purpose === 'mcpCatalog' ? result.catalog : result.autoRefresh).toBeNull()
  })
})

describe('writing the tool policy', () => {
  const policy = () => openMcpServerObjects(material(), sealed()).policy
  const reopen = (envelope: ReturnType<typeof sealNextMcpPolicy>, policyRevision: string, stateKeyVersion = 1) =>
    openMcpToolPolicy(material().keys.policyKey, { ...MCP_SCOPE, policyRevision, stateKeyVersion }, envelope)

  it('seals the next revision under the key version of the opened secret', () => {
    const next = withToolClassification(policy(), 'numbers', 'write')
    expect(next.classifications.map(({ tool }) => tool)).toEqual(['delete_all', 'numbers', 'query-run'])
    const envelope = sealNextMcpPolicy(material(), '2', next)
    expect(reopen(envelope, '3')).toEqual(next)
    expect(() => reopen(envelope, '2')).toThrow()
    expect(() => reopen(envelope, '3', 2)).toThrow()
  })

  it('returns a tool to the label of the server', () => {
    expect(withToolClassification(policy(), 'delete_all', null).classifications).toEqual([{ tool: 'query-run', access: 'read' }])
  })

  it('approves exactly the catalog on the screen when automatic approval is switched off', () => {
    const { catalog } = openMcpServerObjects(material(), sealed())
    const automatic = withAutoApproveToolChanges(policy(), true, catalog)
    expect(automatic).toMatchObject({ autoApproveToolChanges: true, approvedCatalogRef: null, approvedToolsDigest: null })
    expect(withAutoApproveToolChanges(automatic, false, catalog)).toEqual(policy())
    expect(() => withAutoApproveToolChanges(automatic, false, null)).toThrow()
  })
})

describe('publishing a waiting proposal', () => {
  it('re-seals the proposal as the next catalog and names changes only by reference', () => {
    const keys = material()
    const { catalog } = openMcpServerObjects(keys, sealed())
    const proposal = mcpVector('proposal')
    const result = sealMcpProposalAsCatalog(keys, catalog!, { baseCatalogRevision: '4', proposal: proposal.envelope })
    const published = openMcpCatalog(keys.keys.catalogKey, { ...MCP_SCOPE, catalogRevision: '5' }, result.catalog)
    expect(published).toEqual((proposal as unknown as { document: unknown }).document)
    expect(result.catalogRef).toBe(published.catalogRef)
    const ref = (name: string) => mcpToolRef(keys.keys.catalogKey, MCP_SCOPE, name)
    expect(result.changes).toEqual({
      added: [], changed: [], removed: catalog!.tools.map(({ name }) => name).filter((name) => name !== 'query-run').map(ref),
    })
    expect(mcpAuditToolRef(keys, 'numbers')).toBe(ref('numbers'))
    expect(JSON.stringify(result)).not.toContain('query-run')
  })

  it('reports an equal definition as changed only when its producer marked it', () => {
    const keys = material()
    const catalog = openMcpServerObjects(keys, sealed()).catalog!
    const changesFor = (patch: (tool: McpCatalogTool) => McpCatalogTool) => sealMcpProposalAsCatalog(keys, catalog, {
      baseCatalogRevision: '4',
      proposal: sealMcpCatalogProposal(keys.keys.catalogKey, { ...MCP_SCOPE, baseCatalogRevision: '4' }, { ...catalog, tools: catalog.tools.map(patch) }),
    }).changes
    const at = '2026-12-16T13:00:00Z'
    expect(changesFor((tool) => tool.name === 'query-run' ? { ...tool, change: { kind: 'changed', at } } : tool))
      .toEqual({ added: [], changed: [mcpAuditToolRef(keys, 'query-run')], removed: [] })
    // The catalog limits can also cut an unchanged tool: its schema is gone, but the digest stays.
    const { name, title, description, inputSchema, outputSchema, annotations, ...rest } = catalog.tools.find((tool) => tool.name === 'query-run')!
    const listed = { name, title, description, inputSchema, outputSchema, annotations }
    const size = JSON.stringify([{ ...listed, reduced: null }]).length
    const [cut] = reduceMcpCatalog({ tools: [listed], skippedToolCount: 0 }, size - 1)
    expect([inputSchema, cut.inputSchema]).toEqual([expect.any(Object), null])
    expect(changesFor((tool) => tool.name === 'query-run' ? { ...rest, ...cut } : tool)).toEqual({ added: [], changed: [], removed: [] })
  })

  it('refuses a proposal made for another catalog revision', () => {
    const keys = material()
    const { catalog } = openMcpServerObjects(keys, sealed())
    expect(() => sealMcpProposalAsCatalog(keys, catalog!, { baseCatalogRevision: '3', proposal: mcpVector('proposal').envelope })).toThrow()
  })
})

it('derives the access from the hints unless a member chose it', () => {
  const tool = (annotations: Record<string, unknown> | null) => ({ annotations }) as never
  expect(mcpToolAccessOf(tool({ readOnlyHint: false }), null)).toBe('destructive')
  expect(mcpToolAccessOf(tool(null), null)).toBe('unknown')
  expect(mcpToolAccessOf(tool({ readOnlyHint: true }), 'write')).toBe('write')
})
