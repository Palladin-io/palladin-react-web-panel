import { useTranslation } from 'react-i18next'
import { CopyButton } from '../../../shared/components/copy-button'
import { ReadRow, ReadSecretRow, ReadValueRow } from '../../../shared/components/read-rows'
import { useTotp } from '../../../shared/hooks/use-totp'
import { isRenderableTotp, type CustomField, type TotpParams } from '../types'

export function TotpRow({ label, params }: { label: string; params: TotpParams }) {
  const { t } = useTranslation()
  const code = useTotp(params)
  const half = code ? Math.ceil(code.code.length / 2) : 0
  return (
    <ReadRow label={label} actions={<>
      <span
        role="timer"
        aria-live="off"
        aria-label={code ? t('vault.entries.totp.remaining', { seconds: code.expiresIn }) : undefined}
        className={`w-[4ch] text-center text-meta tabular-nums ${code && code.expiresIn < 10 ? 'text-[var(--cv-primary)]' : 'text-[var(--cv-t3)]'}`}
      >
        {code ? t('vault.entries.totp.seconds', { seconds: code.expiresIn }) : null}
      </span>
      <CopyButton value={code?.code ?? ''} label={t('vault.entries.totp.copyCode')} />
    </>}>
      <span className="block font-mono tracking-wide tabular-nums" aria-label={t('vault.entries.totp.currentCode')}>
        {code ? `${code.code.slice(0, half)} ${code.code.slice(half)}` : '••• •••'}
      </span>
    </ReadRow>
  )
}

/** One custom field as a read-only row, shared by Entry details and the submission review. */
export function CustomFieldRow({ field }: { field: CustomField }) {
  if (isRenderableTotp(field)) return <TotpRow label={field.label} params={field.value} />
  const value = typeof field.value === 'string' ? field.value : JSON.stringify(field.value) ?? ''
  if (field.type === 'text' || field.type === 'multiline') {
    return <ReadValueRow label={field.label} value={value} multiline={field.type === 'multiline' || /[\r\n]/.test(value)} />
  }
  return <ReadSecretRow label={field.label} value={value} monospace />
}
