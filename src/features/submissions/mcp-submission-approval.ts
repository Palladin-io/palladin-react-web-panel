import { sealEntryShareCopy } from '../../shared/crypto/entry-share-copy-encryption'
import { newMcpKeySecret, newMcpServerSecret, sealNewMcpObjects, type McpSubmissionPayload } from '../../shared/crypto/mcp-create'
import { sealMcpGrantPackage, type McpScope } from '../../shared/crypto/mcp-grant'
import { randomUuid } from '../../shared/crypto/random-uuid'
import { memberKeyFor } from '../auth'
import { mcpGrantPolicy } from '../grants/grant-policy'
import type { GrantPolicyBody } from '../grants'
import { mcpPackageRecipient } from '../grants/use-mcp-grants'
import { issueEntryCreationChallenges } from '../vaults/api/vault-api'
import { withMcpGrantSession } from '../vaults/mcp/mcp-grant-material'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import { approveSubmissionAsMcpServer, type ApproveAsMcpServerBody, type ApproveSubmissionResponse } from './api/submissions-api'
import { assertSession, currentAuthority } from './submission-approval'

export interface ApproveAsMcpServerInput {
  submissionId: string
  agentId: string
  vaultId: string
  payload: McpSubmissionPayload
  /** Name of the Key Entry created for a submitted API key. */
  keyLabel: string
  iconReference?: string
  /** Null creates the server without access for the Agent. */
  grant: { scope: McpScope; policy: GrantPolicyBody } | null
}

/** Creates the server, its Key Entry and the Agent's access in one request. */
export async function approveAsMcpServer(input: ApproveAsMcpServerInput): Promise<ApproveSubmissionResponse> {
  const { submissionId, agentId, vaultId, payload, grant } = input
  const { privateKey, organizationId, memberId } = currentAuthority()
  const { apiKey } = payload.content
  const recipient = grant ? await mcpPackageRecipient(agentId) : null
  const [vault, challenges] = await Promise.all([getEncryptedVault(vaultId), issueEntryCreationChallenges(vaultId, apiKey ? 2 : 1)])
  const [{ entryId }, keyChallenge] = challenges
  const keyEntry = apiKey && keyChallenge
    ? { entryId: keyChallenge.entryId, revision: '1', secret: newMcpKeySecret(input.keyLabel, apiKey.value) } : undefined
  const secret = newMcpServerSecret(payload, { iconReference: input.iconReference, keyEntryId: keyEntry?.entryId })
  // The Vault response must be the selected Vault in the JWT organization, and its wrapper must address this member.
  const seal = (target: typeof secret, id: string) => sealEntryShareCopy(
    target, vault, { organizationId, memberId, vaultId, entryId: id }, memberKeyFor(privateKey), new AbortController().signal)
  const server: ApproveAsMcpServerBody['server'] = {
    entry: { vaultId, entryId, deliveryPolicy: 'callOnly', ...await seal(secret, entryId) },
    ...(keyEntry ? { keyEntry: { vaultId, entryId: keyEntry.entryId, deliveryPolicy: 'standard' as const, ...await seal(keyEntry.secret, keyEntry.entryId) } } : {}),
    ...sealNewMcpObjects(secret, { organizationId, vaultId, entryId }, payload.content),
  }
  const access = grant && recipient ? await withMcpGrantSession(vaultId, async ({ vaultSigning, vaultKey, vaultKeyVersion }) => {
    const grantId = randomUuid()
    const { policy, expiresAt } = mcpGrantPolicy(grant.policy)
    return { grantId, ...policy, ...sealMcpGrantPackage({
      organizationId, vaultId, server: { entryId, revision: '1', secret }, keyEntry, grantId, packageRevision: '1',
      agent: recipient, toolScope: grant.scope, vaultSigning, vaultKey, vaultKeyVersion, basis: { kind: 'newDecision', expiresAt },
    }) }
  }) : undefined
  assertSession(privateKey)
  return approveSubmissionAsMcpServer(submissionId, { vaultId, server, ...(access ? { grant: access } : {}) })
}
