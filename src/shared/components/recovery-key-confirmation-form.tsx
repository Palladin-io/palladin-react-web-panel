import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AuthStepShell } from './auth-step-shell'
import { Button } from './button'
import { FieldError, FormInput } from './form-field'
import { pickVerificationIndices } from '../lib/mnemonic'

export interface RecoveryKeyConfirmationFormProps {
  mnemonic: string[]
  onConfirmed: () => void
  onBack?: () => void
  isSubmitting: boolean
  error: string | null
  onValidated?: () => void
}

/** Three-word challenge step shared by every recovery-key setup flow. */
export function RecoveryKeyConfirmationForm({
  mnemonic,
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

  const [leftInput, setLeftInput] = useState<boolean[]>([])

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
      error={error}
      title={t('onboarding.confirmTitle')}
      onSubmit={() => { if (allCorrect && !isSubmitting) onConfirmed(); else setAttempted(true) }}
      onBack={isSubmitting ? undefined : onBack}
      actions={<Button type="submit" variant="accent" size="sm" disabled={isSubmitting}>
          {isSubmitting ? t('onboarding.finishingSetup') : t('onboarding.verifyAndComplete')}
        </Button>}
    >
      {indicesToVerify.map((mnemonicIndex, inputIndex) => {
        // A word still being typed is not wrong yet.
        const wrong = correctness[inputIndex] !== 'correct' && (attempted || (leftInput[inputIndex] === true && correctness[inputIndex] === 'wrong'))
        const state = wrong ? 'wrong' : correctness[inputIndex] === 'correct' ? 'correct' : 'empty'
        const errorId = `recovery-word-${mnemonicIndex}-error`
        const markLeft = (left: boolean) => setLeftInput((current) => indicesToVerify.map((_, index) => index === inputIndex ? left : current[index] ?? false))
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
                markLeft(false)
              }}
              onBlur={() => markLeft(true)}
              borderClass={borderClassForState(state)}
              aria-invalid={wrong}
              aria-describedby={wrong ? errorId : undefined}
              placeholder={t('onboarding.confirmWordPlaceholder', { index: mnemonicIndex + 1 })}
            />
            <FieldError id={errorId} message={wrong ? t('onboarding.confirmIncorrect') : null} />
          </div>
        )
      })}
    </AuthStepShell>
  )
}

type WordState = 'empty' | 'correct' | 'wrong'

function borderClassForState(state: WordState): string {
  if (state === 'correct') return 'border-[var(--cv-success)] focus:border-[var(--cv-success)]'
  if (state === 'wrong') return 'border-[var(--cv-primary)] focus:border-[var(--cv-primary)]'
  return 'border-[var(--cv-input-border)] focus:border-[var(--cv-t1)]'
}
