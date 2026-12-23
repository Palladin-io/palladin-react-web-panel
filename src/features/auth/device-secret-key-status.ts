import { queryOptions } from '@tanstack/react-query'
import { wipe } from '@palladin/crypto'
import { loadDeviceSecretKey } from '../../shared/crypto/secret-key'

const DEVICE_SECRET_KEY_QUERY_KEY = ['device-secret-key'] as const

/** Whether this browser holds a wrapped Secret Key for the account; never returns the key. */
export function deviceSecretKeyStatus(accountId: string | undefined) {
  return queryOptions({
    queryKey: [...DEVICE_SECRET_KEY_QUERY_KEY, accountId],
    enabled: Boolean(accountId),
    queryFn: async () => {
      const secret = await loadDeviceSecretKey(accountId!)
      if (!secret) return false
      wipe(secret)
      return true
    },
    staleTime: Infinity,
    gcTime: 0,
  })
}
