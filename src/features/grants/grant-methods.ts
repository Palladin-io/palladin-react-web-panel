import { GRANT_CREDENTIAL_DELIVERY_METHODS, GRANT_METHODS as GRANT_METHOD_FLAGS } from '@palladin/crypto'

/**
 * Grant methods are the delivery channels an Agent may use for a credential, named in the UI by
 * where the secret goes (see brain/Plans/2026-12-18-delivery-channels.md). Protocol ids stay
 * `get`/`exec`/`inject`/`hermes`/`playwright` because the flags mask is bound into the grant AAD.
 *
 * Backend `Grant.Methods` is a [Flags] enum; the API serialises a combined value as a
 * comma-separated string ("get, exec"). These helpers convert between that wire form and
 * the UI's string-array form.
 */
export const GRANT_METHOD_GET = 'get' as const
export const GRANT_METHOD_EXEC = 'exec' as const
export const GRANT_METHOD_INJECT = 'inject' as const
export const GRANT_METHOD_HERMES = 'hermes' as const
export const GRANT_METHOD_PLAYWRIGHT = 'playwright' as const

/** Canonical protocol order (flag bit order); serialisation depends on it. */
export const GRANT_METHODS = [
  GRANT_METHOD_GET,
  GRANT_METHOD_EXEC,
  GRANT_METHOD_INJECT,
  GRANT_METHOD_HERMES,
  GRANT_METHOD_PLAYWRIGHT,
] as const
export type GrantMethod = (typeof GRANT_METHODS)[number]

/** Display order: from the Palladin extension (agent never sees the value) to Direct. */
export const GRANT_METHODS_DISPLAY_ORDER: readonly GrantMethod[] = [
  GRANT_METHOD_INJECT,
  GRANT_METHOD_EXEC,
  GRANT_METHOD_HERMES,
  GRANT_METHOD_PLAYWRIGHT,
  GRANT_METHOD_GET,
]

/** Default for a proactive grant: channels that keep the value away from the agent. */
export const DEFAULT_GRANT_METHODS: GrantMethod[] = [GRANT_METHOD_EXEC, GRANT_METHOD_INJECT]

/** An Agent signs in with a passkey but never reads it. */
export const PASSKEY_GRANT_METHODS: GrantMethod[] = [GRANT_METHOD_INJECT]

export const GRANT_METHOD_LABEL_KEY: Record<GrantMethod, string> = {
  inject: 'grants.methods.injectLabel',
  exec: 'grants.methods.execLabel',
  hermes: 'grants.methods.hermesLabel',
  playwright: 'grants.methods.playwrightLabel',
  get: 'grants.methods.getLabel',
}

export const GRANT_METHOD_DESC_KEY: Record<GrantMethod, string> = {
  inject: 'grants.methods.injectDesc',
  exec: 'grants.methods.execDesc',
  hermes: 'grants.methods.hermesDesc',
  playwright: 'grants.methods.playwrightDesc',
  get: 'grants.methods.getDesc',
}

/** Call (8) is MCP access only and never a granular delivery channel. */
const GRANT_METHOD_BITS: Record<GrantMethod, number> = {
  get: GRANT_METHOD_FLAGS.get,
  exec: GRANT_METHOD_FLAGS.exec,
  inject: GRANT_METHOD_FLAGS.inject,
  hermes: GRANT_METHOD_FLAGS.hermes,
  playwright: GRANT_METHOD_FLAGS.playwright,
}

/**
 * Parse the backend's combined-flags string ("get, exec") into a sorted, de-duplicated method list.
 * Tolerates casing/spacing and unknown tokens (skipped). Returns [] for null/empty so the UI can
 * fall back to a default or hide the badge.
 */
export function parseGrantMethods(raw: string | null | undefined): GrantMethod[] {
  if (!raw) return []
  const known = new Set<string>(GRANT_METHODS)
  const found = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => known.has(s)) as GrantMethod[]
  return GRANT_METHODS.filter((m) => found.includes(m))
}

/** Channel label keys in display order, for read-only summaries of a wire methods string. */
export function grantMethodLabelKeys(raw: string | null | undefined): string[] {
  const methods = parseGrantMethods(raw)
  return GRANT_METHODS_DISPLAY_ORDER.filter((method) => methods.includes(method))
    .map((method) => GRANT_METHOD_LABEL_KEY[method])
}

/** Whether a FULL grant also lets the Agent call MCP tools. No client offers `call` as a choice. */
export function allowsMcpCalls(raw: string | null | undefined): boolean {
  return (raw ?? '').split(',').some((method) => method.trim().toLowerCase() === 'call')
}

/**
 * Serialise the UI's method list to the backend wire form. PascalCase member names joined by ", "
 * (e.g. "Get, Exec") — System.Text.Json's flags converter accepts this for the [Flags] enum.
 */
export function serializeGrantMethods(methods: GrantMethod[]): string {
  const pascal: Record<GrantMethod, string> = {
    get: 'Get',
    exec: 'Exec',
    inject: 'Inject',
    hermes: 'Hermes',
    playwright: 'Playwright',
  }
  return GRANT_METHODS.filter((m) => methods.includes(m))
    .map((m) => pascal[m])
    .join(', ')
}

/** Frozen AAD uses the backend flags value as an unsigned 16-bit integer. */
export function grantMethodsMask(methods: readonly GrantMethod[]): number {
  return GRANT_METHODS.reduce(
    (value, method) => value | (methods.includes(method) ? GRANT_METHOD_BITS[method] : 0),
    0,
  )
}

export function grantMethodsFromMask(mask: number): GrantMethod[] {
  if (!Number.isInteger(mask) || mask < 0 || (mask & ~GRANT_CREDENTIAL_DELIVERY_METHODS) !== 0) return []
  return GRANT_METHODS.filter((method) => (mask & GRANT_METHOD_BITS[method]) !== 0)
}
