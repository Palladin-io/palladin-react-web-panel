import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  sealMcpProposalAsCatalog, sealNextMcpPolicy, withAutoApproveToolChanges,
} from '../../../shared/crypto/mcp-server'
import { publishMcpCatalog, updateMcpPolicy } from './mcp-api'
import { withMcpServerMaterial } from './mcp-material'
import { mcpServerQueryKey, type McpServerDetail } from './use-mcp-server'

export async function setAgentsCanReconnect({ head, shown }: McpServerDetail, enabled: boolean): Promise<void> {
  const policy = { ...shown.policy, agentsCanReconnect: enabled }
  await withMcpServerMaterial(head, (material) => updateMcpPolicy(head.vaultId, head.entryId, {
    expectedPolicyRevision: shown.policyRevision,
    policy: sealNextMcpPolicy(material, shown.policyRevision, policy),
    autoApproveToolChanges: policy.autoApproveToolChanges,
    agentsCanReconnect: enabled,
  }))
}

export async function setAutoApproveToolChanges({ head, shown }: McpServerDetail, enabled: boolean): Promise<void> {
  await withMcpServerMaterial(head, async (material, assertSession) => {
    const policy = withAutoApproveToolChanges(shown.policy, enabled, shown.catalog)
    const publication = enabled && shown.proposal && shown.catalog
      ? sealMcpProposalAsCatalog(material, shown.catalog, shown.catalogRevision, shown.proposal)
      : null
    await updateMcpPolicy(head.vaultId, head.entryId, {
      expectedPolicyRevision: shown.policyRevision,
      policy: sealNextMcpPolicy(material, shown.policyRevision, policy),
      autoApproveToolChanges: enabled,
      agentsCanReconnect: policy.agentsCanReconnect,
      ...(enabled ? {} : { expectedCatalogRevision: shown.catalogRevision }),
    })
    if (!publication) return
    assertSession()
    // The setting is already saved. When this fails, for example because an Agent was faster, the Agent runtime publishes the same tools.
    await publishMcpCatalog(head.vaultId, head.entryId, { expectedCatalogRevision: shown.catalogRevision, ...publication })
      .catch(() => undefined)
  })
}

function useMcpPolicyMutation<T>(server: McpServerDetail, mutationFn: (input: T) => Promise<void>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    // The next write needs the new revision, and a stale one must show what is stored now.
    onSettled: () => queryClient.invalidateQueries({ queryKey: mcpServerQueryKey(server.head) }),
  })
}

export function useMcpServerSettings(server: McpServerDetail) {
  return useMcpPolicyMutation(server, (input: { setting: 'agentsCanReconnect' | 'autoApproveToolChanges'; enabled: boolean }) =>
    (input.setting === 'agentsCanReconnect' ? setAgentsCanReconnect : setAutoApproveToolChanges)(server, input.enabled))
}
