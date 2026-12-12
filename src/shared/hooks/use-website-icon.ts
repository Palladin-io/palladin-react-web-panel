import { useEffect, useState } from 'react'
import { ensureWebsiteIconsWithin, normalizePublicHostname } from '../api/public-assets-api'
import { publicAssetIconReference } from '../crypto/vault-plaintext'

/**
 * Public website icon for a URL or hostname, as an Entry icon reference. Only the
 * public hostname leaves the browser, through the same bounded lookup as Entry creation.
 */
export function useWebsiteIcon(urlOrHost: string | null | undefined): string | null {
  const host = normalizePublicHostname(urlOrHost ?? '')
  const [icon, setIcon] = useState<{ host: string; reference: string } | null>(null)

  useEffect(() => {
    if (!host) return
    let active = true
    void ensureWebsiteIconsWithin([host], 5_000).then((assets) => {
      const asset = assets.get(host)
      if (active && asset) {
        setIcon({ host, reference: publicAssetIconReference({ assetId: asset.id, revision: asset.revision, url: asset.url }) })
      }
    }).catch(() => undefined)
    return () => { active = false }
  }, [host])

  return icon && icon.host === host ? icon.reference : null
}
