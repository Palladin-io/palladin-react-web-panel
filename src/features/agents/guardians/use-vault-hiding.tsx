import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Agent } from '../api/agents-api'
import { AgentAvatar } from '../components/agent-avatar'
import { agentDisplayName } from '../components/agent-presentation'
import { previewHideVault, type RevocationPreview } from './guardianship-api'
import { GuardianDialog, LIST_CLASSES, ROW_CLASSES, RevokedZone, VaultRow } from './guardian-ui'
import { useHideVault } from './use-guardianship'
import { useRevocationFeedback } from './use-revocation-feedback'
import { useMyVaults, type VaultPresentation } from './use-guardian-data'

type AgentIdentity = Pick<Agent, 'agentId' | 'name' | 'iconKey' | 'iconColor'>

/** Showing is immediate; hiding a Vault first asks, next to the buttons, when it revokes something. */
export function useVaultHiding() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { entryName } = useMyVaults()
  const hide = useHideVault()
  const feedback = useRevocationFeedback()
  const [hiding, setHiding] = useState<{ agent: AgentIdentity; vault: VaultPresentation; preview: RevocationPreview } | null>(null)
  const commit = (agentId: string, vault: VaultPresentation) => hide.mutate({ agentId, vaultId: vault.id }, {
    onSuccess: (result) => {
      setHiding(null)
      void feedback.report(result.revokedGrantCount, { vaultIds: result.rotationRequired ? [vault.id] : [] })
    },
    onError: () => toast.error(t('guardians.error')),
  })
  const request = async (agent: AgentIdentity, vault: VaultPresentation) => {
    const preview = await queryClient.fetchQuery({
      queryKey: ['agents', 'revocation-preview', 'hide', agent.agentId, vault.id],
      queryFn: ({ signal }) => previewHideVault(agent.agentId, vault.id, signal),
      staleTime: 0,
      gcTime: 0,
      retry: false,
    }).catch(() => null)
    // Without a preview nobody has seen what hiding revokes, so nothing is hidden.
    if (!preview) toast.error(t('guardians.error'))
    else if (preview.revokedGrantCount) setHiding({ agent, vault, preview })
    else commit(agent.agentId, vault)
  }
  const dialog = hiding ? (
    <GuardianDialog danger title={t('guardians.hide')} confirm={t('guardians.hide')} pending={hide.isPending}
      onClose={() => setHiding(null)} onConfirm={() => commit(hiding.agent.agentId, hiding.vault)}>
      <div className={LIST_CLASSES}>
        <VaultRow vault={hiding.vault} />
        <div className={ROW_CLASSES}>
          <AgentAvatar agent={hiding.agent} size={32} />
          <p className="min-w-0 flex-1 truncate text-ui font-medium text-[var(--cv-t1)]">{agentDisplayName(hiding.agent, t('agents.unnamed'))}</p>
        </div>
      </div>
      <RevokedZone preview={hiding.preview} entryName={entryName} />
    </GuardianDialog>
  ) : null
  return { request, dialog, pending: hide.isPending }
}
