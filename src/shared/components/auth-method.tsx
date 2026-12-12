export type AuthMethod = 'password' | 'qr'

export interface AuthMethodSwitch {
  active: AuthMethod
  onChange: (method: AuthMethod) => void
  /** Unlock wording ("master password") instead of sign-in wording. */
  unlock?: boolean
}
