import { analytics } from '../../../shared/lib/analytics'
import { RecoveryKeyConfirmationForm } from '../../../shared/components/recovery-key-confirmation-form'

export interface RecoveryKeyConfirmStepProps {
  mnemonic: string[]
  onConfirmed: () => void
  onBack: () => void
  isSubmitting: boolean
  error: string | null
}

export function RecoveryKeyConfirmStep({ mnemonic, onConfirmed, onBack, isSubmitting, error }: RecoveryKeyConfirmStepProps) {
  return (
    <RecoveryKeyConfirmationForm
      mnemonic={mnemonic}
      isSubmitting={isSubmitting}
      error={error}
      onBack={onBack}
      onConfirmed={onConfirmed}
      onValidated={captureRecoveryKeyConfirmed}
    />
  )
}

function captureRecoveryKeyConfirmed() {
  analytics.capture('onboarding', 'recovery-key-confirmed')
}
