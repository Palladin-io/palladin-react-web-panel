import { createStore } from 'zustand/vanilla'

// A routing restriction only. Neither the login bootstrap nor the phone
// transfer grants authority to install a session.
export const secretKeyStep = createStore<{ accountId: string } | null>(() => null)

export function enterSecretKeyStep(accountId: string) {
  const step = { accountId }
  secretKeyStep.setState(step, true)
  return () => {
    if (secretKeyStep.getState() === step) secretKeyStep.setState(null, true)
  }
}
