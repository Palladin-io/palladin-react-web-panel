import { Trans } from 'react-i18next'

const LINK_CLASSES = 'underline transition-colors hover:text-[var(--cv-t1)]'

/** Terms and privacy consent line pinned to the bottom of sign-in and registration. */
export function AuthLegalNotice() {
  return (
    <p className="text-micro text-[var(--cv-t3)]">
      <Trans
        i18nKey="auth.legalFooter"
        components={{
          terms: <a href="https://palladin.io/terms/" target="_blank" rel="noopener noreferrer" className={LINK_CLASSES} />,
          privacy: <a href="https://palladin.io/privacy/" target="_blank" rel="noopener noreferrer" className={LINK_CLASSES} />,
        }}
      />
    </p>
  )
}
