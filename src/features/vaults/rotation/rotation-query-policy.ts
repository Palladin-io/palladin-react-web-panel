import { HTTPError } from 'ky'
import { RotationHttpError } from './rotation-api'
import { useRotationStore } from './rotation-store'

/** Without the manage permission there is nothing to show, and asking again cannot change that. */
export function isRotationForbidden(error: unknown): boolean {
  return (error instanceof RotationHttpError && error.status === 403)
    || (error instanceof HTTPError && error.response.status === 403)
}

export const rotationListPolicy = {
  staleTime: 30_000,
  retry: (failures: number, error: Error) => failures < 1 && !isRotationForbidden(error),
  refetchInterval: (query: { state: { error: Error | null } }) => {
    if (isRotationForbidden(query.state.error)) return false
    return Date.now() < useRotationStore.getState().refreshQuicklyUntil ? 2_000 : 30_000
  },
}
