import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { Button } from './button'
import { CopyButton } from './copy-button'
import { InfoZone } from './info-zone'

export interface RecoveryMnemonicPanelProps {
  mnemonic: string[]
  exportFileName?: string
  /** Overrides the danger-zone text, e.g. after recovery replaced the old phrase. */
  warning?: string
  /** Rendered between the words and the danger zone, e.g. a confirmation checkbox. */
  children?: ReactNode
}

/** Numbered recovery words with copy/export inside the danger zone. `ph-no-capture` keeps the phrase out of analytics. */
export function RecoveryMnemonicPanel({
  mnemonic,
  exportFileName = 'palladin-recovery-key.txt',
  warning,
  children,
}: RecoveryMnemonicPanelProps) {
  const { t } = useTranslation()
  const handleExport = () => {
    const content = mnemonic.map((word, i) => `${i + 1}. ${word}`).join('\n')
    const blob = new Blob([content], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = exportFileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <div className="-mb-2 flex min-h-action items-center justify-between">
        <span className="text-micro text-[var(--cv-t3)]">{t('recovery.enterKeyLabel')}</span>
        <CopyButton value={mnemonic.join(' ')} label={t('recoveryPhrase.copyToClipboard')} secret />
      </div>
      <ol className="ph-no-capture grid grid-cols-4 gap-2 text-meta text-[var(--cv-t1)]">
        {mnemonic.map((word, index) => (
          <li key={index} className="flex items-center gap-1.5 rounded-lg border border-[var(--cv-border)] bg-[var(--cv-card-bg)] px-2 py-1.5">
            <span className="w-4 text-right text-micro text-[var(--cv-t3)]">{index + 1}</span>
            <span className="font-mono">{word}</span>
          </li>
        ))}
      </ol>
      {children}
      <InfoZone title={t('recovery.enterKeyLabel')}>
        <p>{warning ?? t('recoveryPhrase.warning')}</p>
        <div><Button variant="subtle" size="sm" onClick={handleExport}>
          <Download size={14} />
          {t('recoveryPhrase.exportAsTxt')}
        </Button></div>
      </InfoZone>
    </>
  )
}
