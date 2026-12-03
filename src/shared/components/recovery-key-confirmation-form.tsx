import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthStepShell } from './auth-step-shell'
import type { AuthStepProgressValue } from './auth-step-progress'
import { Button } from './button'
import { FeedbackSlot, FormInput } from './form-field'
import { pickVerificationIndices } from '../lib/mnemonic'

export interface RecoveryKeyConfirmationFormProps {
  mnemonic: string[]
  progress: AuthStepProgressValue
  onConfirmed: () => void
  onBack?: () => void
  isSubmitting: boolean
  error: string | null
  onValidated?: () => void
}

/** Three-word challenge step shared by every recovery-key setup flow. */
export function RecoveryKeyConfirmationForm({
  mnemonic,
  progress,
  onConfirmed,
  onBack,
  isSubmitting,
  error,
  onValidated,
}: RecoveryKeyConfirmationFormProps) {
  const { t } = useTranslation()
  const indicesToVerify = useMemo(
    () => pickVerificationIndices(mnemonic.length),
    [mnemonic.length],
  )

  const [attempted, setAttempted] = useState(false)
  const [inputs, setInputs] = useState<string[]>(() => indicesToVerify.map(() => ''))

  const correctness = indicesToVerify.map((mnemonicIndex, inputIndex) => {
    const entered = inputs[inputIndex]?.trim().toLowerCase() ?? ''
    if (entered.length === 0) return 'empty' as const
    return entered === mnemonic[mnemonicIndex] ? 'correct' : 'wrong'
  })

  const allCorrect = correctness.every((state) => state === 'correct')
  const validationReportedRef = useRef(false)

  useEffect(() => {
    if (allCorrect && !validationReportedRef.current) {
      onValidated?.()
      validationReportedRef.current = true
    }
  }, [allCorrect, onValidated])

  return (
    <AuthStepShell
      title={t('onboarding.confirmTitle')}
      progress={progress}
      onSubmit={() => { if (allCorrect && !isSubmitting) onConfirmed(); else setAttempted(true) }}
      onBack={isSubmitting ? undefined : onBack}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isSubmitting}>
          {isSubmitting ? t('onboarding.finishingSetup') : t('onboarding.verifyAndComplete')}
        </Button>}
    >
      {indicesToVerify.map((mnemonicIndex, inputIndex) => {
        const state = attempted && correctness[inputIndex] === 'empty' ? 'wrong' : correctness[inputIndex]
        return (
          <div key={mnemonicIndex}>
            <FormInput
              id={`recovery-word-${mnemonicIndex}`}
              label={t('onboarding.confirmWordLabel', { index: mnemonicIndex + 1 })}
              type="text"
              autoFocus={inputIndex === 0}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={inputs[inputIndex]}
              onChange={(event) => {
                const next = [...inputs]
                next[inputIndex] = event.target.value
                setInputs(next)
              }}
              borderClass={borderClassForState(state)}
              placeholder={t('onboarding.confirmWordPlaceholder', { index: mnemonicIndex + 1 })}
            />
            <FeedbackSlot visible={state === 'wrong'} color="red">
              {t('onboarding.confirmIncorrect')}
            </FeedbackSlot>
          </div>
        )
      })}
      {error ? <FeedbackSlot visible color="red">{error}</FeedbackSlot> : null}
    </AuthStepShell>
  )
}

type WordState = 'empty' | 'correct' | 'wrong'

function borderClassForState(state: WordState): string {
  if (state === 'correct') return 'border-[var(--cv-success)] focus:border-[var(--cv-success)]'
  if (state === 'wrong') return 'border-[var(--cv-primary)] focus:border-[var(--cv-primary)]'
  return 'border-[var(--cv-input-border)] focus:border-[var(--cv-t1)]'
}
