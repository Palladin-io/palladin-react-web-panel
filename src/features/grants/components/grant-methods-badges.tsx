import { MetadataBadge } from '../../../shared/components/metadata-badge'
import { useTranslation } from 'react-i18next'
import { GRANT_METHOD_LABEL_KEY, GRANT_METHODS_DISPLAY_ORDER, type GrantMethod } from '../grant-methods'

export interface GrantMethodsBadgesProps {
  methods: GrantMethod[]
}

/** Read-only chips naming the delivery channels a grant permits; nothing when the set is empty. */
export function GrantMethodsBadges({ methods }: GrantMethodsBadgesProps) {
  const { t } = useTranslation()
  if (methods.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1">
      {GRANT_METHODS_DISPLAY_ORDER.filter((method) => methods.includes(method)).map((method) => (
        <MetadataBadge key={method}
          >
          {t(GRANT_METHOD_LABEL_KEY[method])}
        </MetadataBadge>
      ))}
    </div>
  )
}
