import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clipboard, FileText } from 'lucide-react'
import { analytics } from '../../../shared/lib/analytics'
import { AuthIconButton, AuthStepShell } from '../../../shared/components/auth-step-shell'
import { Button } from '../../../shared/components/button'
import { FieldError } from '../../../shared/components/form-field'
import { FormTextarea } from '../../../shared/components/form-textarea'
import { MNEMONIC_WORD_COUNT } from '../../../shared/lib/mnemonic'

export interface EnterRecoveryKeyStepProps {
  initialWords: string[]
  /** Inline error rendered above the submit button (e.g. invalid key). */
  errorMessage: string | null
  onSubmit: (words: string[]) => void
}

/**
 * Normalise a pasted or imported recovery-key blob into a word array.
 *
 * Users paste in wildly different shapes: numbered lines ("1. alpha"),
 * comma-separated, tab-separated, or plain whitespace. We strip punctuation
 * that would never appear in a BIP-39 word, lowercase everything, and split
 * on any run of whitespace.
 */
function parseMnemonicText(raw: string): string[] {
  return raw
    .replace(/[0-9]+\s*[.)]/g, ' ') // "1. ", "1) "
    .replace(/[,;]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
}

export function EnterRecoveryKeyStep({
  initialWords,
  errorMessage,
  onSubmit,
}: EnterRecoveryKeyStepProps) {
  const { t } = useTranslation()
  const [value, setValue] = useState(initialWords.join(' '))
  // Starts with why the last attempt was rejected; any new input clears it.
  const [error, setError] = useState(errorMessage)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    analytics.capture('recovery', 'enter-key-page-viewed')
  }, [])

  const words = parseMnemonicText(value)
  const wordCountValid = words.length === MNEMONIC_WORD_COUNT
  const hasError = error !== null

  const handleSubmit = () => {
    if (!wordCountValid) {
      setError(t('recovery.errorWordCount'))
      return
    }
    setError(null)
    onSubmit(words)
  }

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      setValue(text)
      setError(null)
    } catch (error) {
      console.error('Failed to read clipboard', error)
    }
  }

  const handleFilePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    file
      .text()
      .then((text) => {
        setValue(text)
        setError(null)
      })
      .catch((error) => {
        console.error('Failed to read file', error)
      })
      .finally(() => {
        // Allow re-selecting the same file — input only fires change when
        // the value differs from the previous selection.
        event.target.value = ''
      })
  }

  return (
    <AuthStepShell
      title={t('recovery.enterKeyTitle')}
      onSubmit={handleSubmit}
      actions={<Button type="submit" variant="accent" size="sm">
        {t('recovery.next')}
      </Button>}
      secondary={<>
        <AuthIconButton label={t('recovery.importFromFile')} icon={<FileText size={16} />} onClick={() => fileInputRef.current?.click()} />
        <Button variant="subtle" size="sm" onClick={handlePaste}>
          <Clipboard size={14} />
          {t('recovery.pasteFromClipboard')}
        </Button>
      </>}
    >
      <div>
        <FormTextarea
          id="recovery-key-input"
          label={t('recovery.enterKeyLabel')}
          autoFocus
          rows={4}
          spellCheck={false}
          autoComplete="off"
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          placeholder={t('recovery.enterKeyPlaceholder')}
          hasError={hasError}
          aria-invalid={hasError}
          aria-describedby={hasError ? 'recovery-key-input-error' : undefined}
          monospace
        />
        <FieldError id="recovery-key-input-error" message={error} />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,text/plain"
        className="hidden"
        onChange={handleFilePick}
        />
    </AuthStepShell>
  )
}
