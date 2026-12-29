import { useCallback, useMemo } from 'react'
import { shortenKey } from '../../shared/lib/shorten-key'
import type { AuditLogItem } from './api/audit-api'
import { useAuditAgentNames, type AuditAgentNames } from './use-audit-agent-names'
import { useMcpToolNames } from '../vaults/mcp/use-mcp-tool-names'
import { mcpToolRefs } from './components/mcp-audit-presentation'
import { useAuditGrantReasons } from './use-audit-grant-reasons'
import { useAuditMcpCallDetails, type AuditMcpCallDetails } from './use-audit-mcp-call-details'
import {
  useOrgAuditResourceNames,
  type OrgAuditResourceNames,
} from './use-org-audit-resource-names'

export interface AuditLogPresentation
  extends AuditAgentNames, OrgAuditResourceNames {
  resolveReason: (item: AuditLogItem) => string | undefined
  resolveToolName: (toolRef: string) => string
  resolveMcpCallDetails: (item: AuditLogItem) => AuditMcpCallDetails | undefined
}

export interface AuditLogPresentationOptions {
  enabled?: boolean
  entryNameById?: Readonly<Record<string, string>>
  vaultNameById?: Readonly<Record<string, string>>
}

/**
 * One presentation model for every Audit Log surface. Callers pass the whole
 * object to `AuditLogList`, so adding another resolver here automatically
 * reaches the global, dashboard, Agent, Member, Vault and Entry logs.
 */
export function useAuditLogPresentation(
  items: AuditLogItem[],
  options: AuditLogPresentationOptions = {},
): AuditLogPresentation {
  const principals = useAuditAgentNames(items, options.enabled ?? true)
  const resources = useOrgAuditResourceNames(items)
  const resolveReason = useAuditGrantReasons(items)
  const toolRows = useMemo(() => items.filter(({ metadata }) => mcpToolRefs(metadata).length > 0), [items])
  const resolveToolName = useMcpToolNames(toolRows)
  const resolveMcpCallDetails = useAuditMcpCallDetails(items)

  const entryNameById = useMemo(
    () => ({ ...resources.entryNameById, ...options.entryNameById }),
    [resources.entryNameById, options.entryNameById],
  )
  const vaultNameById = useMemo(
    () => ({ ...resources.vaultNameById, ...options.vaultNameById }),
    [resources.vaultNameById, options.vaultNameById],
  )

  const resolveEntryName = useCallback(
    (entryId: string) => entryNameById[entryId] ?? shortenKey(entryId),
    [entryNameById],
  )
  const resolveVaultName = useCallback(
    (vaultId: string) => vaultNameById[vaultId] ?? shortenKey(vaultId),
    [vaultNameById],
  )

  return {
    ...principals,
    ...resources,
    entryNameById,
    vaultNameById,
    resolveEntryName,
    resolveVaultName,
    resolveReason,
    resolveToolName,
    resolveMcpCallDetails,
  }
}
