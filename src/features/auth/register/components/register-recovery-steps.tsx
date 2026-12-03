import { useTranslation } from 'react-i18next'
import { AuthStepShell } from '../../../../shared/components/auth-step-shell'
import { useAuthStepProgress } from '../../../../shared/hooks/use-auth-step-progress'
import { Button } from '../../../../shared/components/button'
import { EmergencyKitPanel } from '../../../../shared/components/emergency-kit-panel'
import { RecoveryKeyConfirmationForm } from '../../../../shared/components/recovery-key-confirmation-form'
import { RecoveryMnemonicPanel } from '../../../../shared/components/recovery-mnemonic-panel'
import type { EmergencyKitMaterial } from '../../../../shared/crypto/secret-key'

interface RegisterRecoveryStepProps {
  mnemonic: string[]
  onBack: () => void
  onContinue: () => void
}

export function RegisterRecoveryStep({ mnemonic, onBack, onContinue }: RegisterRecoveryStepProps) {
  const { t } = useTranslation()
  return (
    <AuthStepShell
      wide
      title={t('onboarding.recoveryKeyTitle')}
      progress={useAuthStepProgress('register', 1)}
      onBack={onBack}
      actions={<Button variant="accent" size="sm" onClick={onContinue}>
          {t('onboarding.savedRecoveryKey')}
        </Button>}
    >
      <RecoveryMnemonicPanel mnemonic={mnemonic} />
    </AuthStepShell>
  )
}

interface RegisterRecoveryConfirmStepProps {
  mnemonic: string[]
  isSubmitting: boolean
  error: string | null
  onBack: () => void
  onConfirmed: () => void
}

export function RegisterRecoveryConfirmStep({
  mnemonic,
  isSubmitting,
  error,
  onBack,
  onConfirmed,
}: RegisterRecoveryConfirmStepProps) {
  return (
    <RecoveryKeyConfirmationForm
      mnemonic={mnemonic}
      progress={useAuthStepProgress('register', 2)}
      isSubmitting={isSubmitting}
      error={error}
      onBack={onBack}
      onConfirmed={onConfirmed}
    />
  )
}

export function RegisterEmergencyKitStep({ kit, onContinue }: { kit: EmergencyKitMaterial; onContinue: () => void }) {
  const { t } = useTranslation()
  return (
    <EmergencyKitPanel
      kit={kit}
      title={t('emergencyKit.title')}
      progress={useAuthStepProgress('register', 3)}
      onContinue={onContinue}
    />
  )
}
