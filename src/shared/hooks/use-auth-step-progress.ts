import type { AuthStepProgressValue } from '../components/auth-step-progress'

const STEP_COUNT = { register: 4, setup: 4, recovery: 4 } as const

export type AuthStepFlow = keyof typeof STEP_COUNT

export function useAuthStepProgress(flow: AuthStepFlow, current: number): AuthStepProgressValue {
  return { current, total: STEP_COUNT[flow] }
}
