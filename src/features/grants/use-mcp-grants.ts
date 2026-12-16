import { useMutation, useQueryClient } from '@tanstack/react-query'
import { hasApiErrorKey } from '../../shared/api/error-response'
import { openMcpMemberScope, sealMcpGrantPackage, type McpPackageRecipient, type McpScope } from '../../shared/crypto/mcp-grant'
import { randomUuid } from '../../shared/crypto/random-uuid'
import { takeMcpServerMaterial } from '../../shared/crypto/mcp-server'
import { getAgent } from '../agents'
import { changeMcpGrantScope, createMcpGrant, getMcpDependents } from '../vaults/mcp/mcp-api'
import { nextPackageRevision, openMcpPackageEntries, withMcpGrantSession } from '../vaults/mcp/mcp-grant-material'
import type { GrantPolicyBody } from './grant-policy'
import { GRANT_MUTATION_INVALIDATION_KEYS } from './query-keys'

/** The grant changed since it was shown; the list has to be read again. */
export class McpGrantChangedError extends Error {
  constructor() {
    super('The MCP access grant changed after it was shown')
    this.name = 'McpGrantChangedError'
  }
}

/** The Agent's current encryption key; a missing key or suite is never guessed. */
export async function mcpPackageRecipient(agentId: string): Promise<McpPackageRecipient> {
  const agent = await getAgent(agentId)
  if (agent.agentId !== agentId || !agent.publicKey || !agent.keySuiteId) throw new Error('The Agent has no usable encryption key')
  return {
    agentId, accessEpoch: agent.accessEpoch, publicKey: agent.publicKey,
    keySuiteId: agent.keySuiteId, keyVersion: agent.recipientKeyVersion,
  }
}

export interface CreateMcpGrantInput {
  vaultId: string
  entryId: string
  agentId: string
  scope: McpScope
  policy: GrantPolicyBody
}

export async function createMcpAccessGrant({ vaultId, entryId, agentId, scope, policy }: CreateMcpGrantInput): Promise<void> {
  const agent = await mcpPackageRecipient(agentId)
  await withMcpGrantSession(vaultId, async (session) => {
    const entries = await openMcpPackageEntries(session, entryId)
    const grantId = randomUuid()
    const material = sealMcpGrantPackage({ ...session, ...entries, grantId, packageRevision: '1', agent, toolScope: scope })
    session.assertSession()
    await createMcpGrant(vaultId, entryId, { grantId, agentId, ...material, ...policy })
  })
}

export interface ChangeMcpGrantScopeInput {
  vaultId: string
  entryId: string
  grantId: string
  /** The scope on the member's screen, which the change replaces. */
  shown: McpScope
  scope: McpScope
}

export async function changeMcpAccessScope({ vaultId, entryId, grantId, shown, scope }: ChangeMcpGrantScopeInput): Promise<void> {
  const grant = (await getMcpDependents(vaultId, entryId)).grants.find((item) => item.grantId === grantId && item.mcpEntryId === entryId)
  if (!grant) throw new McpGrantChangedError()
  const agent = await mcpPackageRecipient(grant.agentId)
  await withMcpGrantSession(vaultId, async (session) => {
    const entries = await openMcpPackageEntries(session, entryId)
    const server = takeMcpServerMaterial(entries.server.secret, { organizationId: session.organizationId, vaultId, entryId })
    try {
      if (!sameMcpScope(openMcpMemberScope(server, grantId, grant.packageRevision, grant.memberScope), shown)) throw new McpGrantChangedError()
    } finally {
      server.release()
    }
    const material = sealMcpGrantPackage({
      ...session, ...entries, grantId, agent, toolScope: scope, packageRevision: nextPackageRevision(grant.packageRevision),
    })
    session.assertSession()
    try {
      await changeMcpGrantScope(vaultId, entryId, grantId, { expectedPackageRevision: grant.packageRevision, ...material })
    } catch (error) {
      throw await hasApiErrorKey(error, 'mcp-package-stale') ? new McpGrantChangedError() : error
    }
  })
}

export function sameMcpScope(left: McpScope, right: McpScope): boolean {
  const key = (scope: McpScope) => scope.kind === 'selected' ? `selected:${[...scope.tools].sort().join(',')}` : scope.kind
  return key(left) === key(right)
}

function useMcpGrantMutation<T>(mutationFn: (input: T) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () => { for (const queryKey of GRANT_MUTATION_INVALIDATION_KEYS) void queryClient.invalidateQueries({ queryKey }) },
  })
}

export const useCreateMcpGrant = () => useMcpGrantMutation(createMcpAccessGrant)
export const useChangeMcpGrantScope = () => useMcpGrantMutation(changeMcpAccessScope)
