import { useTranslation } from 'react-i18next'
import { ErrorState } from '../../../../shared/components/error-state'
import { ReadCard, ReadRow, ReadValueRow } from '../../../../shared/components/read-rows'
import { env } from '../../../../shared/lib/env'
import type { McpHandoverResult } from '../mcp-extension-handover'

/** Why the extension did not take over, with the ways that remain: install it, or use the command line. */
export function McpHandoverNotice({ failure, command, onRetry }: {
  failure: Exclude<McpHandoverResult, 'accepted'> | null
  command: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const installUrl = failure === 'notInstalled' ? env.extensionInstallUrl : null
  return <>
    {failure ? <ErrorState message={t(`mcp.handover.${failure}`)} retryLabel={t('mcp.create.continueInExtension')} onRetry={onRetry} /> : null}
    <ReadCard>
      {installUrl ? (
        <ReadRow label={t('mcp.handover.extension')}>
          <a href={installUrl} target="_blank" rel="noopener noreferrer"
            className="font-medium text-[var(--cv-t1)] underline-offset-2 transition-colors hover:text-[var(--cv-primary)] hover:underline">{t('mcp.handover.install')}</a>
        </ReadRow>
      ) : null}
      <ReadValueRow label={t('mcp.create.cliCommand')} value={command} />
    </ReadCard>
  </>
}
