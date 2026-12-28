import { publicAssetIconReference } from '@palladin/crypto'
import { ensureWebsiteIconsWithin } from '../../../shared/api/public-assets-api'

/** The automatic icon of a server's host, as an Entry icon reference; null when the catalog has none in time. */
export async function mcpWebsiteIcon(host: string): Promise<string | null> {
  const asset = (await ensureWebsiteIconsWithin([host], 1_500).catch(() => null))?.get(host)
  return asset ? publicAssetIconReference({ assetId: asset.id, revision: asset.revision, url: asset.url }) : null
}
