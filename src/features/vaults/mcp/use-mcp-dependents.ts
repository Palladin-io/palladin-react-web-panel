import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { shortenKey } from '../../../shared/lib/shorten-key'
import { ENTRY_TYPE_CREDENTIAL, ENTRY_TYPE_KEY, type ReadEntryType } from '../../../shared/types/entry-type'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { getMcpDependents } from './mcp-api'
import { withMcpServerMaterial } from './mcp-material'
import { mcpEntryHead } from './use-mcp-entry-head'

interface McpDependents {
  serverNames: string[]
  /** False when a server could not be read, so it may depend on the Entry too. */
  complete: boolean
}

/** The backend knows which servers use a Key. */
async function serversUsingKey(vaultId: string, entryId: string): Promise<McpDependents> {
  const { mcpEntryIds } = await getMcpDependents(vaultId, entryId)
  const entries = useMemberSyncStore.getState().vaults.get(vaultId)?.entries
  return { complete: true, serverNames: mcpEntryIds.map((id) => entries?.get(id)?.payload?.memberLabel ?? shortenKey(id)) }
}

/** Only the encrypted server names its sign-in Credential, so the servers of the Vault are opened on this device. */
async function serversSigningInWith(vaultId: string, entryId: string): Promise<McpDependents> {
  const { vaults } = useMemberSyncStore.getState()
  const vault = vaults.get(vaultId)
  const result: McpDependents = { serverNames: [], complete: vault?.status === 'ready' }
  for (const record of vault?.entries.values() ?? []) {
    // An archived server can be restored, and then it needs its sign-in again.
    if (record.state === 'deleted') continue
    if (record.corrupt || !record.payload) {
      result.complete = false
      continue
    }
    const head = mcpEntryHead(vaults, vaultId, record.entryId)
    if (!head) continue
    try {
      if (await withMcpServerMaterial(head, (material) => material.signInEntryId) === entryId) result.serverNames.push(record.payload.memberLabel)
    } catch {
      result.complete = false
    }
  }
  return result
}

/** What stops working when this Key or Credential is deleted; read only while the deletion is being confirmed. */
export function useMcpDependencyWarning(
  vaultId: string, entryId: string, type: ReadEntryType, confirming: boolean,
): { isChecking: boolean; warning: string | null } {
  const { t } = useTranslation()
  const isKey = type === ENTRY_TYPE_KEY
  const { data, isLoading, isError } = useQuery({
    queryKey: ['mcp', 'dependents', vaultId, entryId],
    queryFn: () => (isKey ? serversUsingKey : serversSigningInWith)(vaultId, entryId),
    enabled: confirming && (isKey || type === ENTRY_TYPE_CREDENTIAL), staleTime: 0, gcTime: 0, retry: false,
  })
  const servers = data?.serverNames.join(', ')
  const warning = servers ? t(isKey ? 'vault.entry.detail.deleteKeyUsedByMcp' : 'vault.entry.detail.deleteCredentialUsedByMcp', { servers })
    : isError || data?.complete === false ? t('vault.entry.detail.deleteMcpUnchecked') : null
  return { isChecking: isLoading, warning }
}
