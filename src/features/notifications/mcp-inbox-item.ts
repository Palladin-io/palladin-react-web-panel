import type { TFunction } from 'i18next'
import type { OpenedGrantReason } from '../grants'
import { mcpScopeLabel } from '../grants/mcp-scope-presentation'
import type { DecryptedMemberVault } from '../vaults/sync/member-sync-store'
import { MCP_ACCESS_PENDING } from './notification-presentation'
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
  } }
}
