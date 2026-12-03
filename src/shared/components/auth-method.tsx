import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { Icon } from './icon'

export type AuthMethod = 'password' | 'qr'

export interface AuthMethodSwitch {
  active: AuthMethod
  onChange: (method: AuthMethod) => void
  /** Unlock wording ("master password") instead of sign-in wording. */
  unlock?: boolean
}

/** The other sign-in method, as one light action in the bottom row. */
export function AuthMethodLink({ active, onChange, unlock }: AuthMethodSwitch) {
  const { t } = useTranslation()
  return active === 'password'
    ? <Button variant="ghost" size="sm" onClick={() => onChange('qr')}>
      <Icon name="qr_code_scanner" size={14} />
      {t(unlock ? 'unlock.withQr' : 'login.signInWithQr')}
    </Button>
    : <Button variant="ghost" size="sm" onClick={() => onChange('password')}>
      {t(unlock ? 'qrSignIn.useMasterPassword' : 'qrSignIn.usePassword')}
    </Button>
}
