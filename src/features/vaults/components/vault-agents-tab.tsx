import { OrgGrantsPanel } from '../../grants'

export function VaultAgentsTab({
  vaultId,
  highlightGrantId,
}: {
  vaultId: string
  highlightGrantId?: string
}) {
  return <OrgGrantsPanel vaultId={vaultId} highlightGrantId={highlightGrantId} />
}
