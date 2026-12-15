import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ErrorState } from '../../shared/components/error-state'
import { VaultDetailHeader } from './components/vault-detail-header'
import { KeyHistoryView } from './rotation/key-history-view'
import { useRotationStore } from './rotation/rotation-store'
import {
  VaultDetailTabs,
  type VaultDetailTab,
} from './components/vault-detail-tabs'
import { VaultSettingsForm } from './components/vault-settings-form'
import { useVault } from './use-vault'

export interface VaultSettingsPageProps {
  vaultId: string
}

/**
 * Standalone settings page kept for deep linking (`/vaults/:id/settings`).
 * Visually mirrors the detail page — same header + tab bar — and embeds
 * the shared {@link VaultSettingsForm}. Switching tabs from here pops
 * back into the regular detail page so the user keeps a consistent
 * navigation model. Inherits the theme-aware gradient + text colour
 * from `_authenticated.tsx` (mirroring `vault-detail-page.tsx`).
 */
export function VaultSettingsPage({ vaultId }: VaultSettingsPageProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const vault = useVault(vaultId)
  const keyHistoryOpen = useRotationStore((state) => state.historyVaultId === vaultId)

  const goToDetail = () => {
    navigate({ to: '/vaults/$vaultId', params: { vaultId } })
  }

  const handleTabChange = (tab: VaultDetailTab) => {
    if (tab === 'settings') return
    // Other tabs live on the detail route — pop back so the user lands
    // on the right tab without us duplicating the entire detail page.
    goToDetail()
  }

  return (
    <div className="min-h-screen text-[var(--cv-t1)]">
      <div className="px-6 py-8">
        {vault.isPending ? (
          <div className="h-32 animate-pulse rounded-2xl bg-[var(--cv-card-bg)]" />
        ) : vault.isError || !vault.data ? (
          <ErrorState message={t('vault.errorLoad')} onRetry={vault.refetch} />
        ) : keyHistoryOpen ? <KeyHistoryView vault={vault.data} /> : (
          <>
            <VaultDetailHeader
              title={vault.data.name}
              subtitle={t('vault.subtitle.entryCount', {
                count: vault.data.entryCount,
              })}
              onBack={goToDetail}
            />
            <VaultDetailTabs active="settings" onChange={handleTabChange} />
            {/* Re-key on the vault id so navigating between two vaults
                wipes all local form state — the new mount seeds from
                fresh props. */}
            <VaultSettingsForm
              key={vault.data.id}
              vault={vault.data}
              onSaved={goToDetail}
            />
          </>
        )}
      </div>
    </div>
  )
}
