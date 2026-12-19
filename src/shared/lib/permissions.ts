/**
 * Bitwise permission flags mirroring the backend `Permission` enum.
 * The auth store exposes a numeric `permissions` value — AND it with
 * these constants to gate UI affordances.
 *
 * Convention: Read{Resource} / Write{Resource} — never per-action flags.
 * Bits 256/512 are reserved for billing plan feature flags.
 */

/** Administer agents: every Agent, cut-off and owner assignment. */
export const PERMISSION_AGENT_MANAGE = 16
/** Manage agents: pair own Agents and manage the ones the person owns or guards. */
export const PERMISSION_AGENT_OWN = 1024
export const PERMISSION_ADD_USER = 1
export const PERMISSION_ORGANIZATION_MANAGEMENT = 2
export const PERMISSION_GRANT_MANAGE = 32
export const PERMISSION_AUDIT_VIEW = 128
export const PERMISSION_VAULT_MANAGE = 8
export const PERMISSION_READ_API_KEY = 4096
export const PERMISSION_WRITE_API_KEY = 8192

/** Agents section, own Agents and pairing; administrators keep them too. */
export function canUseAgents(permissions: number): boolean {
  return (permissions & (PERMISSION_AGENT_OWN | PERMISSION_AGENT_MANAGE)) !== 0
}

export function canAdministerAgents(permissions: number): boolean {
  return (permissions & PERMISSION_AGENT_MANAGE) !== 0
}

export const canPairAgent = canUseAgents
