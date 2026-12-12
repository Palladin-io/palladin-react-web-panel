/**
 * Grant lifecycle status — camelCase strings matching the backend
 * JsonStringEnumConverter. Mirrors the `Status` enum on the Grant entity:
 * PENDING / ACTIVE / EXPIRED / REVOKED / CONSUMED / DENIED / SUPERSEDED.
 */
export const GRANT_STATUS_PENDING = 'pending' as const
export const GRANT_STATUS_ACTIVE = 'active' as const
export const GRANT_STATUS_EXPIRED = 'expired' as const
export const GRANT_STATUS_REVOKED = 'revoked' as const
export const GRANT_STATUS_CONSUMED = 'consumed' as const
export const GRANT_STATUS_DENIED = 'denied' as const
export const GRANT_STATUS_SUPERSEDED = 'superseded' as const

export const GRANT_STATUSES = [
  GRANT_STATUS_PENDING,
  GRANT_STATUS_ACTIVE,
  GRANT_STATUS_EXPIRED,
  GRANT_STATUS_REVOKED,
  GRANT_STATUS_CONSUMED,
  GRANT_STATUS_DENIED,
  GRANT_STATUS_SUPERSEDED,
] as const

export type GrantStatus = string
