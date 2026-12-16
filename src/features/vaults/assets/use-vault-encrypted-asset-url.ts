import { useEffect, useState } from 'react'
import { decryptPresentationAsset, wipe } from '@palladin/crypto'
import { validatePresentationAssetDimensions } from './icon-dimensions'
import { openMemberVaultKey } from '../../../shared/crypto/vault-protocol'
import { parseJwtPayload } from '../../../shared/lib/jwt'
import { memberKeyFor, useAuthStore } from '../../auth'
import { getEncryptedVault } from '../sync/member-sync-api'
import { downloadEncryptedAsset } from './encrypted-asset-api'
import { releaseKey } from '../../../shared/crypto/key-lifetime'
import type { SecretKeyHandle } from '@palladin/crypto'

export function useVaultEncryptedAssetUrl(
  vaultId: string,
  assetId: string | null,
  entryId?: string,
): {
  url: string | null
  corrupt: boolean
} {
  const privateKey = useAuthStore((state) => state.privateKey)
  const memberId = useAuthStore((state) => state.userId)
  const accessToken = useAuthStore((state) => state.accessToken)
  const target = entryId ? 2 : 1
  const requestKey = assetId && memberId && accessToken && privateKey
    ? `${vaultId}:${assetId}:${entryId ?? ''}:${memberId}`
    : null
  const [state, setState] = useState<{ requestKey: string; url: string | null; corrupt: boolean } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | null = null
    if (!requestKey || !assetId || !memberId || !accessToken || !privateKey) return () => controller.abort()
    let organizationId: unknown
    try {
      organizationId = parseJwtPayload(accessToken)['org_id']
    } catch {
      return () => controller.abort()
    }
    if (typeof organizationId !== 'string') return () => controller.abort()
    const memberPrivateKey = privateKey
    void (async () => {
      let vaultKey: SecretKeyHandle | undefined
      let plaintext: Uint8Array | undefined
      try {
        const vault = await getEncryptedVault(vaultId, controller.signal)
        const keyVersion = vault.currentKeyEpoch.vaultKeyVersion
        vaultKey = await openMemberVaultKey(vault.memberVaultKey, memberKeyFor(memberPrivateKey))
        const remote = await downloadEncryptedAsset(vaultId, assetId, controller.signal)
        if (remote.target !== target || remote.entryId !== entryId) {
          throw new Error('Encrypted presentation asset scope mismatch')
        }
        const decrypted = await decryptPresentationAsset(remote.ciphertext, {
          organizationId,
          vaultId,
          assetId,
          target,
          ...(entryId ? { entryId } : {}),
          keyVersion,
          memberKeyGeneration: vault.memberKeyGeneration,
        }, vaultKey)
        plaintext = decrypted.bytes
        if (decrypted.mediaType !== remote.mediaType) throw new Error('Vault asset media type mismatch')
        const blob = new Blob([new Uint8Array(plaintext)], { type: decrypted.mediaType })
        const { width, height } = await validatePresentationAssetDimensions(blob)
        // A key rotation replaces an icon no key opens with a 1x1 image; keep showing the default glyph for it.
        if (width === 1 && height === 1) throw new Error('Encrypted presentation asset is a placeholder')
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setState({ requestKey, url: objectUrl, corrupt: false })
      } catch {
        if (!controller.signal.aborted) setState({ requestKey, url: null, corrupt: true })
      } finally {
        releaseKey(vaultKey)
        if (plaintext) wipe(plaintext)
      }
    })()
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [accessToken, assetId, entryId, memberId, privateKey, requestKey, target, vaultId])

  return state?.requestKey === requestKey ? { url: state.url, corrupt: state.corrupt } : { url: null, corrupt: false }
}
