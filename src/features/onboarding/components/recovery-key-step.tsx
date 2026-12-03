import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { analytics } from '../../../shared/lib/analytics'
import { AuthStepShell } from '../../../shared/components/auth-step-shell'
import { useAuthStepProgress } from '../../../shared/hooks/use-auth-step-progress'
import { Button } from '../../../shared/components/button'
import { RecoveryMnemonicPanel } from '../../../shared/components/recovery-mnemonic-panel'

export interface RecoveryKeyStepProps {
  mnemonic: string[]
  onContinue: () => void
  onBack?: () => void
}

export function RecoveryKeyStep({ mnemonic, onContinue, onBack }: RecoveryKeyStepProps) {
  const { t } = useTranslation()
  const progress = useAuthStepProgress('setup', 1)

  useEffect(() => {
    analytics.capture('onboarding', 'recovery-key-page-viewed')
  }, [])

  return (
    <AuthStepShell
      wide
      title={t('onboarding.recoveryKeyTitle')}
      progress={progress}
      onBack={onBack}
      actions={<Button variant="accent" size="sm" onClick={onContinue}>
          {t('onboarding.savedRecoveryKey')}
        </Button>}
    >
      <RecoveryMnemonicPanel mnemonic={mnemonic} />
    </AuthStepShell>
  )
}
