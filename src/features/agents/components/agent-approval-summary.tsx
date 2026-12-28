import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { READ_CARD_CLASSES, ReadCard, ReadRow } from '../../../shared/components/read-rows'
import type { AgentKeyProtection } from '../api/agents-api'
import { KeyProtectionValue } from './agent-key-protection'
import { formatAgentDateTime } from './agent-presentation'

export interface AgentApprovalDetails {
  hostnameLabel: string
  hostname?: string | null
  ipLabel: string
  ip?: string | null
  publicKey?: string | null
  expiresAt?: string
  keyProtection?: AgentKeyProtection | null
}

/** Who is being approved: the same identity card and read rows as the Agent submission review. */
export function AgentApprovalSummary({ avatar, name, type, owner, details }: {
  avatar: ReactNode
  name: string
  type: string
  /** The person the Agent will belong to. */
  owner?: string
  details?: AgentApprovalDetails
}) {
  const { t } = useTranslation()
  return (
    <>
      <div className={`${READ_CARD_CLASSES} flex items-center gap-3 px-[0.875rem] py-2.5`}>
        {avatar}
        <div className="min-w-0 flex-1">
          <p className="break-words text-heading-sm font-semibold text-[var(--cv-t1)]">{name}</p>
          <p className="mt-1 break-words text-meta text-[var(--cv-t3)]">
            <span className="sr-only">{t('agents.pairing.type')}</span>
            <span>{type}</span>
          </p>
        </div>
      </div>
      {details ? (
        <ReadCard>
          {owner ? <ReadRow label={t('guardians.owner')}>{owner}</ReadRow> : null}
          <ReadRow label={details.hostnameLabel}><span className="break-words">{details.hostname || '—'}</span></ReadRow>
          <ReadRow label={details.ipLabel}><span className="break-words">{details.ip || '—'}</span></ReadRow>
          <ReadRow label={t('agents.pairing.publicKey')}><span className="break-words">{details.publicKey || '—'}</span></ReadRow>
          {details.expiresAt ? (
            <ReadRow label={t('agents.pairing.expiresLabel')}>{formatAgentDateTime(details.expiresAt)}</ReadRow>
          ) : null}
          {details.keyProtection ? (
            <ReadRow label={t('agents.keyProtection.label')}><KeyProtectionValue value={details.keyProtection} /></ReadRow>
          ) : null}
        </ReadCard>
      ) : null}
    </>
  )
}
