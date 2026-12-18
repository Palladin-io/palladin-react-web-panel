import { useMutation, useQueryClient } from '@tanstack/react-query'
import { hasApiErrorKey } from '../../shared/api/error-response'
import {
  isMcpCryptoError, MCP_RECIPIENT_CHANGED, sealMcpGrantPackage, type McpObjectEnvelope, type McpPackageRecipient, type McpScope,
} from '../../shared/crypto/mcp-grant'
import { randomUuid } from '../../shared/crypto/random-uuid'
import { getAgent } from '../agents'
import { changeMcpGrantScope, createMcpGrant, getMcpServer } from '../vaults/mcp/mcp-api'
import { rotateMcpServerStateKey } from '../vaults/mcp/mcp-state-key-rotation'
import { McpEntryChangedError, McpRecipientChangedError, nextPackageRevision, openReviewedMcpEntries, withMcpGrantSession } from '../vaults/mcp/mcp-grant-material'
import { mcpGrantPolicy, type GrantPolicyBody } from './grant-policy'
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
  reviewedRevision: string | null
  scope: McpScope
  policy: GrantPolicyBody
}

/**
 * New access waits until the keys of an access that ended have changed; the next confirmation is then about the
 * server's new revision.
 */
export async function finishEndedAccess(vaultId: string, entryId: string): Promise<void> {
  if (!(await getMcpServer(vaultId, entryId)).stateKeyRotationRequired) return
  await rotateMcpServerStateKey(vaultId, entryId)
  throw new McpEntryChangedError()
}

export async function createMcpAccessGrant({ vaultId, entryId, agentId, reviewedRevision, scope, policy: requested }: CreateMcpGrantInput): Promise<void> {
  const { policy, expiresAt } = mcpGrantPolicy(requested)
  await finishEndedAccess(vaultId, entryId)
  const agent = await mcpPackageRecipient(agentId)
  await withMcpGrantSession(vaultId, async (session) => {
    const entries = await openReviewedMcpEntries(session, entryId, reviewedRevision)
    const grantId = randomUuid()
    const material = sealMcpGrantPackage({
      ...session, ...entries, grantId, packageRevision: '1', agent, toolScope: scope, basis: { kind: 'newDecision', expiresAt },
    })
    session.assertSession()
    await createMcpGrant(vaultId, entryId, { grantId, agentId, ...material, ...policy })
  })
}

/** What the card shows: the change replaces exactly this revision. */
/** `copy` stays encrypted: only the core opens it again for the next revision. */
export interface ShownMcpScope { scope: McpScope; packageRevision: string; copy: McpObjectEnvelope }

export interface ChangeMcpGrantScopeInput {
  vaultId: string
  entryId: string
  grantId: string
  agentId: string
  reviewedRevision: string | null
  shown: ShownMcpScope
  scope: McpScope
}

export async function changeMcpAccessScope({ vaultId, entryId, grantId, agentId, reviewedRevision, shown, scope }: ChangeMcpGrantScopeInput): Promise<void> {
  const agent = await mcpPackageRecipient(agentId)
  await withMcpGrantSession(vaultId, async (session) => {
    const entries = await openReviewedMcpEntries(session, entryId, reviewedRevision)
    let material: ReturnType<typeof sealMcpGrantPackage>
    try {
      material = sealMcpGrantPackage({
        ...session, ...entries, grantId, agent, toolScope: scope, packageRevision: nextPackageRevision(shown.packageRevision),
        basis: { kind: 'openedScope', copy: shown.copy },
      })
    } catch (error) {
      if (isMcpCryptoError(error, MCP_RECIPIENT_CHANGED)) throw new McpRecipientChangedError(agentId)
      throw error
    }
    session.assertSession()
    try {
      await changeMcpGrantScope(vaultId, entryId, grantId, { expectedPackageRevision: shown.packageRevision, ...material })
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
    // The input can name tools, which must not stay in the mutation cache.
    gcTime: 0,
    mutationFn,
    onSettled: () => { for (const queryKey of GRANT_MUTATION_INVALIDATION_KEYS) void queryClient.invalidateQueries({ queryKey }) },
  })
}

export const useCreateMcpGrant = () => useMcpGrantMutation(createMcpAccessGrant)
export const useChangeMcpGrantScope = () => useMcpGrantMutation(changeMcpAccessScope)
