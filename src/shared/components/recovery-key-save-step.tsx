import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthStepShell } from './auth-step-shell'
import { Button } from './button'
import { ConfirmCheckbox } from './confirm-checkbox'
import { RecoveryExportButton, RecoveryMnemonicPanel } from './recovery-mnemonic-panel'

export interface RecoveryKeySaveStepProps {
  mnemonic: string[]
  title: string
  continueLabel: string
  /** Replaces the storage note, e.g. after recovery replaced the old phrase. */
  warning?: string
  onBack?: () => void
  onContinue: () => void
}

/** Shows the phrase; continuing requires the "I have saved it" acknowledgement. */
export function RecoveryKeySaveStep({ mnemonic, title, continueLabel, warning, onBack, onContinue }: RecoveryKeySaveStepProps) {
  const { t } = useTranslation()
  const [saved, setSaved] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const missing = attempted && !saved
  return (
    <AuthStepShell
      wide
      title={title}
      onBack={onBack}
      secondary={<RecoveryExportButton mnemonic={mnemonic} />}
      issues={missing ? [t('auth.issues.confirmRecoverySaved')] : []}
      actions={<Button variant="accent" size="sm" onClick={() => { if (saved) onContinue(); else setAttempted(true) }}>
        {continueLabel}
      </Button>}
    >
      <RecoveryMnemonicPanel mnemonic={mnemonic} warning={warning} />
      <ConfirmCheckbox id="recovery-key-saved" label={t('recoveryPhrase.savedConfirm')} checked={saved}
        onChange={setSaved} invalid={missing} />
    </AuthStepShell>
  )
}
