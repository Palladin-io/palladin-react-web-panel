import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ACCENT_ICON_BUTTON_SM_CLASS } from '../../../shared/components/button'
import { Icon } from '../../../shared/components/icon'
import { useAuthStore } from '../../auth'
import { PopoverMenu } from '../components/popover-menu'
import { ensureAgentTestsVault } from './ensure-agent-tests-vault'

export function VaultListActionsMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const privateKey = useAuthStore((state) => state.privateKey)
  const [pending, setPending] = useState(false)

  const ensure = async () => {
    if (!privateKey) return
    setPending(true)
    const result = await ensureAgentTestsVault(privateKey)
    setPending(false)
    if (result.status === 'failed') {
      toast.error(t('vault.errorCreate'))
      return
    }
    void navigate({ to: '/vaults/$vaultId', params: { vaultId: result.vaultId } })
  }

  return (
    <PopoverMenu
      trigger={<Icon name="more_horiz" size={14} />}
      ariaLabel={pending ? t('vault.creating') : t('common.moreActions')}
      disabled={pending || !privateKey}
      triggerClassName={ACCENT_ICON_BUTTON_SM_CLASS}
      items={[{ icon: 'terminal', label: t('vault.agentTests.create'), onSelect: () => void ensure() }]}
    />
  )
}
