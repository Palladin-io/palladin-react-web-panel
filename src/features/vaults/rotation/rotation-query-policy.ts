import { HTTPError } from 'ky'
import { RotationHttpError } from './rotation-api'

/** Without the manage permission there is nothing to show, and asking again cannot change that. */
export function isRotationForbidden(error: unknown): boolean {
  return (error instanceof RotationHttpError && error.status === 403)
    || (error instanceof HTTPError && error.response.status === 403)
}

export const rotationListPolicy = {
  staleTime: 30_000,
  retry: (failures: number, error: Error) => failures < 1 && !isRotationForbidden(error),
  refetchInterval: (query: { state: { error: Error | null } }) => isRotationForbidden(query.state.error) ? false as const : 30_000,
}
