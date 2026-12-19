import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { publicAssetIconReference, presentationIconReference } from '@palladin/crypto'
import { ensureWebsiteIconsWithin } from '../../../shared/api/public-assets-api'
import { hasApiErrorKey } from '../../../shared/api/error-response'
import { editMcpServerSecret, mcpServerConnection, type McpServerConnection, type McpServerEdit } from '../../../shared/crypto/mcp-create'
import { mcpServerHost } from '../../../shared/crypto/mcp-server'
import { openMemberSecret } from '../../../shared/crypto/entry-protocol'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getCanonicalEntry } from '../api/vault-api'
import { openCurrentMemberEntrySecret } from '../sync/current-member-entry-reader'
import { getEncryptedVault } from '../sync/member-sync-api'
import { raiseEntryRevisionFloor, verifiedEntryRevision } from '../sync/entry-revision-floor'
import { useMemberSyncStore } from '../sync/member-sync-store'
import { prepareCanonicalEntryUpdate } from '../use-update-canonical-entry'
import { updateMcpServer } from './mcp-api'
import { McpEntryChangedError } from './mcp-grant-material'
import type { McpEntryHead } from './mcp-material'
import { mcpServerQueryKey } from './use-mcp-server'

const CONNECTION_QUERY_KEY = ['mcp', 'connection'] as const

/** The address and header of a saved server, read while it is being edited. */
export function useMcpServerConnection({ vaultId, entryId, currentRevision, currentKeyVersion }: McpEntryHead) {
  const queryClient = useQueryClient()
  const sessionKey = useAuthStore((state) => state.privateKey)
  const session = useAuthStore((state) => state.cryptoSessionGeneration)
  const query = useQuery({
    queryKey: [...CONNECTION_QUERY_KEY, vaultId, entryId, currentRevision, session], enabled: sessionKey !== null, gcTime: 0, staleTime: Infinity,
    queryFn: async (): Promise<McpServerConnection> => {
      const { userId, privateKey } = useAuthStore.getState()
      if (!userId || !privateKey) throw new Error('Vault is locked')
      return mcpServerConnection(await openCurrentMemberEntrySecret({
        userId, vaultId, entryId, memberPrivateKey: privateKey, expectedRevision: currentRevision, expectedKeyVersion: currentKeyVersion,
      }))
    },
  })
  useEffect(() => {
    if (!sessionKey) queryClient.removeQueries({ queryKey: CONNECTION_QUERY_KEY })
  }, [queryClient, sessionKey])
  return { ...query, data: sessionKey ? query.data : undefined }
}

export interface UpdateMcpServerInput extends Omit<McpServerEdit, 'icon'> {
  /** The revision the member edits. */
  head: McpEntryHead
  /** Undefined leaves the icon to the server's address; a null reference returns to the automatic icon. */
  icon?: { reference: string | null; color: string | null }
}

async function websiteIcon(host: string): Promise<string | null> {
  const asset = (await ensureWebsiteIconsWithin([host], 1_500).catch(() => null))?.get(host)
  return asset ? publicAssetIconReference({ assetId: asset.id, revision: asset.revision, url: asset.url }) : null
}

/** The automatic icon follows the address; an icon the member chose stays. */
async function nextIcon(
  chosen: UpdateMcpServerInput['icon'], saved: string | null, hosts: { current: string; next: string },
): Promise<McpServerEdit['icon']> {
  if (chosen) return chosen.reference ? chosen : { reference: await websiteIcon(hosts.next), color: null }
  if (hosts.current === hosts.next) return undefined
  const wasAutomatic = saved === null || saved === await websiteIcon(hosts.current)
  return wasAutomatic ? { reference: await websiteIcon(hosts.next), color: null } : undefined
}

export async function updateMcpServerEntry({ head, icon, ...edit }: UpdateMcpServerInput): Promise<void> {
  const { vaultId, entryId } = head
  const { privateKey, cryptoSessionGeneration } = useAuthStore.getState()
  if (!privateKey) throw new Error('Vault is locked')
  const [vault, detail] = await Promise.all([getEncryptedVault(vaultId), getCanonicalEntry(vaultId, entryId)])
  if (detail.currentRevision !== head.currentRevision || detail.currentRevision !== await verifiedEntryRevision(vaultId, entryId)) throw new McpEntryChangedError()
  const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
  const previous = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
    organizationId: detail.organizationId, vaultId, entryId, revision: detail.currentRevision,
  }).finally(() => releaseKey(vaultKey))
  const before = mcpServerConnection(previous)
  const next = editMcpServerSecret(previous, { ...edit, icon: await nextIcon(icon, presentationIconReference(previous.icon) ?? null, {
    current: before.host, next: edit.header ? mcpServerHost(edit.header.url) ?? before.host : before.host,
  }) })
  const after = mcpServerConnection(next)
  const { material } = await prepareCanonicalEntryUpdate(vaultId, {
    detail, vault, cryptoSessionGeneration, previousCanonicalMemberSecret: previous, nextCanonicalMemberSecret: next,
  }, entryId)
  try {
    await updateMcpServer(vaultId, entryId, {
      update: material, ...(after.keyEntryId ? { keyEntryId: after.keyEntryId } : {}),
      resetConnection: after.url !== before.url || after.keyEntryId !== before.keyEntryId || after.headerName !== before.headerName,
    })
    await raiseEntryRevisionFloor(vaultId, entryId, (BigInt(detail.currentRevision) + 1n).toString())
  } catch (error) {
    throw await hasApiErrorKey(error, 'stale-revision') ? new McpEntryChangedError() : error
  }
}

export function useUpdateMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    // The input holds the name and address of the server.
    gcTime: 0,
    mutationFn: updateMcpServerEntry,
    // A refused save means that this device is behind, so the newer revision is fetched in both cases.
    onSettled: (_data, _error, { head }) => {
      useMemberSyncStore.getState().retry()
      return queryClient.invalidateQueries({ queryKey: mcpServerQueryKey(head) })
    },
  })
}
