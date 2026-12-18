import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { hasApiErrorKey } from '../../shared/api/error-response'
import { sealMcpGrantPackage, type McpScope } from '../../shared/crypto/mcp-grant'
import { openMcpAccessRequest } from '../../shared/crypto/mcp-access-request'
import { openMemberVaultKey } from '../../shared/crypto/vault-protocol'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import { organizationIdFromAccessToken } from '../../shared/lib/organization-scope'
import { NOTIFICATIONS_CACHE_ROOT_KEY, resolvePendingGrantNotification } from '../../shared/lib/pending-grant-notification-reconciliation'
import { memberKeyFor, useAuthStore } from '../auth'
import { approveMcpGrant } from '../vaults/mcp/mcp-api'
import { openReviewedMcpEntries, withMcpGrantSession } from '../vaults/mcp/mcp-grant-material'
import { getEncryptedVault } from '../vaults/sync/member-sync-api'
import { denyGrant, type PendingGrant } from './api/pending-grants-api'
import { mcpGrantPolicy, type GrantPolicyBody } from './grant-policy'
import { GRANTS_QUERY_KEY } from './query-keys'
import { finishEndedAccess, mcpPackageRecipient } from './use-mcp-grants'

const MCP_REQUEST_QUERY_KEY = ['grants', 'mcp-request'] as const

async function openRequest(grant: PendingGrant) {
  const { privateKey, accessToken } = useAuthStore.getState()
  const organizationId = organizationIdFromAccessToken(accessToken)
  if (!privateKey || !organizationId || !grant.entryId || !grant.agentId) throw new Error('MCP access request cannot be verified')
  const vault = await getEncryptedVault(grant.vaultId)
  if (vault.id !== grant.vaultId || vault.organizationId !== organizationId) throw new Error('Vault does not match the request')
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  try {
    const opened = openMcpAccessRequest(grant, vault, vaultKey, {
      organizationId, vaultId: grant.vaultId, entryId: grant.entryId, grantId: grant.id, agentId: grant.agentId,
    })
    if (useAuthStore.getState().privateKey !== privateKey) throw new Error('Vault lock session changed')
    return opened
  } finally {
    releaseKey(vaultKey)
  }
}

/** The signed reason and requested tools, verified with the Agent's current signing key before a decision. */
export function useMcpAccessRequest(grant: PendingGrant) {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const query = useQuery({
    queryKey: [...MCP_REQUEST_QUERY_KEY, grant.id, session], queryFn: () => openRequest(grant),
    enabled: sessionKey !== null, staleTime: 0, gcTime: 0, retry: false,
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: MCP_REQUEST_QUERY_KEY })
  }, [queryClient, sessionKey])
  return { ...query, data: sessionKey ? query.data : undefined }
}

/** Sends a decision; a request decided elsewhere is closed the same way and reported as `alreadyDecided`. */
async function decide(send: () => Promise<void>): Promise<{ alreadyDecided: boolean }> {
  try {
    await send()
    return { alreadyDecided: false }
  } catch (error) {
    if (await hasApiErrorKey(error, 'grant-not-pending')) return { alreadyDecided: true }
    throw error
  }
}

function closeRequest(queryClient: QueryClient, grantId: string) {
  resolvePendingGrantNotification(queryClient, grantId)
  void queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY })
  void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_CACHE_ROOT_KEY, refetchType: 'none' })
}

export interface ApproveMcpRequestInput {
  grant: Pick<PendingGrant, 'id' | 'vaultId'> & { entryId: string; agentId: string }
  reviewedRevision: string | null
  scope: McpScope
  policy: GrantPolicyBody
}

export function useApproveMcpRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: async ({ grant, reviewedRevision, scope, policy: requested }: ApproveMcpRequestInput) => {
      const { policy, expiresAt } = mcpGrantPolicy(requested)
      await finishEndedAccess(grant.vaultId, grant.entryId)
      const agent = await mcpPackageRecipient(grant.agentId)
      return withMcpGrantSession(grant.vaultId, async (session) => {
        const entries = await openReviewedMcpEntries(session, grant.entryId, reviewedRevision)
        const material = sealMcpGrantPackage({
          ...session, ...entries, grantId: grant.id, packageRevision: '1', agent, toolScope: scope, basis: { kind: 'newDecision', expiresAt },
        })
        session.assertSession()
        return decide(() => approveMcpGrant(grant.vaultId, grant.entryId, grant.id, { ...material, ...policy }))
      })
    },
    onSuccess: (_result, { grant }) => closeRequest(queryClient, grant.id),
  })
}

export function useDenyMcpRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ vaultId, grantId }: { vaultId: string; grantId: string }) => decide(() => denyGrant(vaultId, grantId)),
    onSuccess: (_result, { grantId }) => closeRequest(queryClient, grantId),
  })
}
