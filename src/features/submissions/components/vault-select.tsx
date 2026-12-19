import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { IconSelect } from '../../../shared/components/icon-select'
import { VaultIconCircle } from '../../vaults/components/vault-icon-circle'
import { DEFAULT_VAULT_COLOR, DEFAULT_VAULT_ICON } from '../../vaults/components/vault-presentation'
import { useMemberSyncStore } from '../../vaults/sync/member-sync-store'
import { buildMemberVaultList } from '../../vaults/sync/member-vault-list'
import { useWritableVaultIds } from './use-writable-vault-choice'

export function VaultSelect({ id, value, onChange, disabled = false }: {
  id: string
  value: string
  onChange: (vaultId: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const vaults = useMemberSyncStore((state) => state.vaults)
  const writable = useWritableVaultIds()
  const items = useMemo(() => buildMemberVaultList(vaults), [vaults])
  return (
    <IconSelect id={id} label={t('submissions.review.vault')} value={value} disabled={disabled || writable.length === 0} onChange={onChange}
      searchPlaceholder={t('submissions.review.searchVaults')} emptyText={t('submissions.review.noVaults')}
      options={writable.flatMap((vaultId) => {
        const item = items.find((candidate) => candidate.id === vaultId)
        return item ? [{
          value: item.id, label: item.name ?? '',
          icon: <VaultIconCircle vaultId={item.id} icon={item.icon ?? DEFAULT_VAULT_ICON} color={item.color ?? DEFAULT_VAULT_COLOR} size={26} bare />,
        }] : []
      })} />
  )
}
