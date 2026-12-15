import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { FeedbackSlot } from '../../../shared/components/form-field'
import { ModalShell } from '../../../shared/components/modal-shell'
import { SecretInput } from '../../../shared/components/secret-input'
import { IncorrectMasterPasswordError, useConfirmMasterPassword } from '../use-confirm-master-password'

export interface ConfirmMasterPasswordDialogProps {
  title: string
  onConfirmed: () => void
  onClose: () => void
}

export function ConfirmMasterPasswordDialog({ title, onConfirmed, onClose }: ConfirmMasterPasswordDialogProps) {
  const { t } = useTranslation()
  const confirm = useConfirmMasterPassword()
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!password || confirm.isPending) return
    setError(null)
    confirm.mutate(password, {
      onSuccess: () => { setPassword(''); onConfirmed() },
      onError: (failure) => setError(t(failure instanceof IncorrectMasterPasswordError
        ? 'unlock.errorIncorrect' : 'unlock.errorGeneric')),
    })
  }

  return (
    <ModalShell
      onClose={confirm.isPending ? undefined : onClose}
      ariaLabel={title}
      title={title}
      width={440}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" className="flex-1" onClick={onClose} disabled={confirm.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="accent" size="sm" className="flex-[2]" type="submit" form="confirm-master-password"
            disabled={!password || confirm.isPending}>
            {t('common.continue')}
          </Button>
        </DialogFooter>
      }
    >
      <form id="confirm-master-password" noValidate onSubmit={submit}>
        <SecretInput
          id="confirm-master-password-input"
          label={t('unlock.passwordLabel')}
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(next) => { setPassword(next); setError(null) }}
          shown={shown}
          onToggleShown={() => setShown((value) => !value)}
          disabled={confirm.isPending}
          error={error !== null}
        />
        <FeedbackSlot visible={error !== null} color="red">{error}</FeedbackSlot>
      </form>
    </ModalShell>
  )
}
