import { EntityIconFrame } from '../../../shared/components/entity-icon-frame'
import { useVaultEncryptedAssetUrl } from '../assets/use-vault-encrypted-asset-url'
import { Icon } from '../../../shared/components/icon'

export interface VaultIconCircleProps {
  vaultId: string
  /** Material Symbols Rounded glyph name. */
  icon: string
  /** Vault accent colour (hex) for the glyph and its border. */
  color: string
  /** Design-pixel size before the global comfortable-density scale. */
  size?: number
}

/** Vault identity tile on the shared Agent/Entry/Vault frame. */
export function VaultIconCircle({
  vaultId,
  icon,
  color,
  size = 32,
}: VaultIconCircleProps) {
  const assetId = icon.startsWith('vault-asset:') ? icon.slice('vault-asset:'.length) : null
  const asset = useVaultEncryptedAssetUrl(vaultId, assetId)
  if (asset.url) {
    return <EntityIconFrame size={size} image={<img src={asset.url} alt="" />} />
  }
  return (
    <EntityIconFrame size={size} color={color}>
      <Icon name={assetId ? 'shield' : icon.replace(/^builtin:/, '')} size={Math.round(size * 0.5)} color={color} />
    </EntityIconFrame>
  )
}
