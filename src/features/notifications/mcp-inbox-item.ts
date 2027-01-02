import type { TFunction } from 'i18next'
import type { OpenedGrantReason } from '../grants'
import { mcpScopeLabel } from '../grants/mcp-scope-presentation'
import type { DecryptedMemberVault } from '../vaults/sync/member-sync-store'
import type { McpSubmissionSummary } from '../submissions'
import { MCP_ACCESS_PENDING, MCP_SUBMISSION_PENDING } from './notification-presentation'
import type { NotificationItem } from './notifications-api'

function serverMetadata(item: NotificationItem, vaults: ReadonlyMap<string, DecryptedMemberVault>): Record<string, string> {
  const { vaultId = '', entryId = '' } = item.metadata ?? {}
  const entry = vaults.get(vaultId)?.entries.get(entryId)
  const payload = entry && !entry.corrupt ? entry.payload : undefined
  return { ...(payload?.memberLabel ? { mcpServer: payload.memberLabel } : {}), ...(payload?.urlDomain ? { mcpHost: payload.urlDomain } : {}) }
}

/** The card of an MCP access request; every name comes from this device, never from the notification. */
export function mcpAccessItem(
  item: NotificationItem, vaults: ReadonlyMap<string, DecryptedMemberVault>, opened: OpenedGrantReason | undefined, t: TFunction,
): NotificationItem {
  return { ...item, type: MCP_ACCESS_PENDING, metadata: {
    ...item.metadata, ...serverMetadata(item, vaults), ...(opened?.mcpScope ? { mcpScope: mcpScopeLabel(opened.mcpScope, t) } : {}),
    ...(opened?.reason ? { reason: opened.reason } : {}),
  } }
}

/** The card of a submitted server: nothing is saved yet, so every value comes from the verified payload. */
export function mcpSubmissionItem(
  item: NotificationItem, submission: McpSubmissionSummary, vaults: ReadonlyMap<string, DecryptedMemberVault>, t: TFunction,
): NotificationItem {
  const vaultName = vaults.get(submission.suggestedVaultId ?? '')?.metadata?.name
  return { ...item, type: MCP_SUBMISSION_PENDING, metadata: {
    ...item.metadata, ...(vaultName ? { vaultName } : {}), mcpServer: submission.name, mcpHost: submission.host, mcpTools: t('mcp.detail.toolCount', { count: submission.toolCount }),
  } }
}

/** The card of a tool change that waits for approval; `changes` is unknown until the change was opened. */
export function mcpCatalogItem(item: NotificationItem, vaults: ReadonlyMap<string, DecryptedMemberVault>, changes: number | undefined, t: TFunction): NotificationItem {
  return { ...item, metadata: {
    ...item.metadata, ...serverMetadata(item, vaults), ...(changes === undefined ? {} : { mcpChanges: t('mcp.catalog.changeCount', { count: changes }) }),
  } }
}

/** A card about the connection of a saved server. */
export function mcpServerItem(item: NotificationItem, vaults: ReadonlyMap<string, DecryptedMemberVault>): NotificationItem {
  return { ...item, metadata: { ...item.metadata, ...serverMetadata(item, vaults) } }
}
