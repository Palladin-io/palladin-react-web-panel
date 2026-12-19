import { useMutation, useQueryClient } from '@tanstack/react-query'
import { openMemberSecret, resealUnsupportedEntryForDeletion, sealCanonicalEntry } from '../../shared/crypto/entry-protocol'
import { openMemberVaultKey, openVaultDiscoveryKey } from '../../shared/crypto/vault-protocol'
import { memberKeyFor, useAuthStore } from '../auth'
import { deleteEntry, getCanonicalEntry } from './api/vault-api'
import { getEncryptedVault } from './sync/member-sync-api'
import { useMemberSyncStore } from './sync/member-sync-store'
import { isUnsupportedEntry } from '../../shared/stores/member-sync-store'
import { VAULTS_QUERY_KEY } from './use-vaults'
import { releaseKey } from '../../shared/crypto/key-lifetime'
import { assertMcpSuccessor } from '../../shared/crypto/mcp-rotation'
import { McpEntryChangedError } from './mcp/mcp-grant-material'
import { verifiedEntryRevision } from './sync/entry-revision-floor'
import type { SecretKeyHandle } from '@palladin/crypto'

export function useDeleteEntry(vaultId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (entryId: string) => {
      const privateKey = useAuthStore.getState().privateKey
      if (!privateKey) throw new Error('Vault is locked')
      const displayed = useMemberSyncStore.getState().vaults.get(vaultId)?.entries.get(entryId)
      const [vault, detail] = await Promise.all([
        getEncryptedVault(vaultId), getCanonicalEntry(vaultId, entryId),
      ])
      if (useAuthStore.getState().privateKey !== privateKey) throw new Error('Vault was locked while deleting Entry')
      if (!displayed || detail.currentRevision !== displayed.currentRevision
        || detail.currentKeyVersion !== displayed.currentKeyVersion) {
        useMemberSyncStore.getState().retry()
        throw new Error('Current Entry detail changed after Member sync')
      }
      const vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(privateKey))
      let discoveryKey: SecretKeyHandle | undefined
      try {
        const nextRevision = (BigInt(detail.currentRevision) + 1n).toString()
        const coordinates = {
          organizationId: detail.organizationId, vaultId, entryId,
          revision: nextRevision,
          entryKeyRevision: '1',
          entryKeyVersion: detail.currentKeyVersion + 1,
          memberIndexRevision: nextRevision,
          vaultKeyVersion: vault.currentKeyEpoch.vaultKeyVersion,
          vdkVersion: vault.currentKeyEpoch.vdkVersion,
          memberKeyGeneration: vault.memberKeyGeneration,
        }
        let envelopes: Awaited<ReturnType<typeof resealUnsupportedEntryForDeletion>>
        if (isUnsupportedEntry(useMemberSyncStore.getState().vaults, vaultId, entryId)) {
          envelopes = await resealUnsupportedEntryForDeletion(coordinates, {
            entryKey: detail.entryKey, memberIndex: detail.memberIndex, memberSecret: detail.memberSecret,
            revision: detail.currentRevision, memberIndexRevision: detail.memberIndexRevision,
          }, vaultKey)
        } else {
          discoveryKey = await openVaultDiscoveryKey(vault, vaultKey)
          const secret = await openMemberSecret(detail.entryKey, detail.memberSecret, vaultKey, {
            organizationId: detail.organizationId, vaultId, entryId, revision: detail.currentRevision,
          })
          // The tombstone carries this content on, so an MCP server or Key must not be one the device has seen replaced.
          if ((secret.entryType === 'mcp' || secret.entryType === 'key')
            && await verifiedEntryRevision(vaultId, entryId) !== detail.currentRevision) {
            useMemberSyncStore.getState().retry()
            throw new McpEntryChangedError()
          }
          assertMcpSuccessor(secret, secret)
          envelopes = await sealCanonicalEntry(coordinates, secret, vaultKey, discoveryKey, 5)
        }
        if (useAuthStore.getState().privateKey !== privateKey) throw new Error('Vault was locked while deleting Entry')
        const controller = new AbortController()
        const unsubscribe = useAuthStore.subscribe((state) => {
          if (state.privateKey !== privateKey) controller.abort()
        })
        let response: Awaited<ReturnType<typeof deleteEntry>>
        try {
          response = await deleteEntry(vaultId, entryId, {
            baseRevision: detail.currentRevision,
            newEntryKey: envelopes.entryKey,
            memberSecret: envelopes.memberSecret,
            memberIndex: envelopes.memberIndex,
          }, controller.signal)
        } finally {
          unsubscribe()
        }
        if (useAuthStore.getState().privateKey === privateKey) {
          const current = useMemberSyncStore.getState().vaults.get(vaultId)?.entries.get(entryId)
          if (current) {
            useMemberSyncStore.getState().reconcileEntry(vaultId, {
              ...current, state: 'deleted', currentRevision: response.currentRevision,
              currentKeyVersion: envelopes.entryKey.descriptor.keyVersion,
              memberIndexRevision: envelopes.memberIndex.descriptor.resourceRevision,
            })
          }
        }
      } finally {
        releaseKey(vaultKey)
        releaseKey(discoveryKey)
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: VAULTS_QUERY_KEY })
      useMemberSyncStore.getState().retry()
    },
  })
}
