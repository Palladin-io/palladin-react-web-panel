import { useTranslation } from 'react-i18next'
import { presentationIconReference } from '@palladin/crypto'
import { ReadRow } from '../../../../shared/components/read-rows'
import { useWebsiteIcon } from '../../../../shared/hooks/use-website-icon'
import { ENTRY_TYPE_MCP } from '../../../../shared/types/entry-type'
import { AgentAvatar, useAgents } from '../../../agents'
import { EntryIcon } from '../../components/entry-icon'
import { VaultPresentationIcon } from '../../components/vault-presentation-icon'
import { useMemberSyncStore } from '../../sync/member-sync-store'

interface IconSize { size: number; bare?: boolean }

/** The icon saved on the MCP Entry. */
export function McpServerIcon({ vaultId, entryId, ...size }: IconSize & { vaultId: string; entryId: string }) {
  const icon = useMemberSyncStore((state) => state.vaults.get(vaultId)?.entries.get(entryId)?.payload?.icon)
  return <VaultPresentationIcon vaultId={vaultId} entryId={entryId} icon={presentationIconReference(icon ?? null) ?? undefined} type={ENTRY_TYPE_MCP} {...size} />
}

/** The service icon of a host that has no Entry yet. */
export function McpHostIcon({ host, ...size }: IconSize & { host: string }) {
  return <EntryIcon icon={useWebsiteIcon(host) ?? undefined} type={ENTRY_TYPE_MCP} {...size} />
}

/** Negative margin keeps the 40px icon from making a row taller than the others. */
const ROW_ICON_CLASSES = '-my-2 flex'

export function McpAgentRow({ agentId, label }: { agentId: string | null; label: string }) {
  const { t } = useTranslation()
  const agent = useAgents().data?.find((item) => item.agentId === agentId)
  const name = agent?.name ?? t('grants.unknownAgent')
  return (
    <ReadRow label={label} actionsAlign="center" actions={(
      <span className={ROW_ICON_CLASSES}>
        <AgentAvatar agent={{ name, agentId: agentId ?? '', iconKey: agent?.iconKey ?? null, iconColor: agent?.iconColor ?? null }} size={40} />
      </span>
    )}>
      <span className="block truncate font-medium">{name}</span>
    </ReadRow>
  )
}

export function McpServerRow({ name, host, entry }: { name: string; host: string; entry?: { vaultId: string; entryId: string } }) {
  const { t } = useTranslation()
  return (
    <ReadRow label={t('mcp.detail.server')} actionsAlign="center" actions={(
      <span className={ROW_ICON_CLASSES}>{entry ? <McpServerIcon {...entry} size={40} /> : <McpHostIcon host={host} size={40} />}</span>
    )}>
      <span className="block truncate"><span className="font-medium">{name}</span><span className="text-[var(--cv-t3)]"> · {host}</span></span>
    </ReadRow>
  )
}
