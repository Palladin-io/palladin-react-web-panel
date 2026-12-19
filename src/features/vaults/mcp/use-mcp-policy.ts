import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  mcpAuditToolRef, sealMcpProposalAsCatalog, sealNextMcpPolicy, withAutoApproveToolChanges, withToolClassification,
  type McpToolClassification,
} from '../../../shared/crypto/mcp-server'
import { publishMcpCatalog, updateMcpPolicy } from './mcp-api'
import { withMcpServerMaterial } from './mcp-material'
import { mcpServerQueryKey, type McpServerDetail, type McpToolView } from './use-mcp-server'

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
    // Sealed first, because saving the policy deletes the proposal. One made for an older catalog is left to the Agent runtime.
    const publication = enabled && shown.catalog && shown.proposal?.baseCatalogRevision === shown.catalogRevision
      ? sealMcpProposalAsCatalog(material, shown.catalog, shown.proposal)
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

/** `access: null` returns the tool to the server's own hints. */
export async function classifyMcpTool({ head, shown }: McpServerDetail, tool: McpToolView, access: McpToolClassification | null): Promise<void> {
  const policy = withToolClassification(shown.policy, tool.name, access)
  const to = access ?? tool.serverAccess
  await withMcpServerMaterial(head, (material) => updateMcpPolicy(head.vaultId, head.entryId, {
    expectedPolicyRevision: shown.policyRevision,
    policy: sealNextMcpPolicy(material, shown.policyRevision, policy),
    autoApproveToolChanges: policy.autoApproveToolChanges,
    agentsCanReconnect: policy.agentsCanReconnect,
    // The same class chosen by hand changes nothing that the audit log compares.
    ...(to === tool.access ? {} : { classificationChange: { toolRef: mcpAuditToolRef(material, tool.name), from: tool.access, to } }),
  }))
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

export function useClassifyMcpTool(server: McpServerDetail) {
  return useMcpPolicyMutation(server, (input: { tool: McpToolView; access: McpToolClassification | null }) =>
    classifyMcpTool(server, input.tool, input.access))
}
