import { useState } from 'react'

export type QrSignInState =
  | { step: 'starting' }
  | { step: 'waiting'; qr: string; expiresAt: number }
  | { step: 'compare'; sas: string }
  | { step: 'expired' | 'rejected' | 'failed' | 'unavailable' }

/**
 * Passwordless sign-in approved on a signed-in phone. The phone-approved
 * session contract is not in the backend yet (CVT-690), so the product reports
 * the flow as unavailable; the design workbench drives the other states.
 */
export function useQrSignIn(onSignedIn: () => void) {
  void onSignedIn
  const [state] = useState<QrSignInState>({ step: 'unavailable' })
  return { state, restart: async () => {}, cancel: () => {} }
}
