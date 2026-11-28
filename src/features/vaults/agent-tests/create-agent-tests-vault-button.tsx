import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { useAuthStore } from '../../auth'
import { seedAgentTestsVault } from './seed-agent-tests-vault'

export interface CreateAgentTestsVaultButtonProps {
  className?: string
}

export function CreateAgentTestsVaultButton({ className }: CreateAgentTestsVaultButtonProps) {
  const { t } = useTranslation()
  const privateKey = useAuthStore((state) => state.privateKey)
  const [pending, setPending] = useState(false)

  const create = async () => {
    if (!privateKey) return
    setPending(true)
    const result = await seedAgentTestsVault(privateKey)
    setPending(false)
    if (result === 'failed') toast.error(t('vault.errorCreate'))
  }

  return (
    <Button variant="subtle" size="sm" icon="terminal" disabled={pending || !privateKey}
      onClick={() => void create()} className={className}>
      {pending ? t('vault.creating') : t('vault.agentTests.create')}
    </Button>
  )
}
