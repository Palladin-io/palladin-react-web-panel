import {
  buildCanonicalGrantEnvelopeV3,
  buildCanonicalGrantEnvelopeV4,
  buildCanonicalGrantEnvelopeV5,
  GRANT_DELIVERY_POLICY,
  GRANT_METHODS,
  type BuildGrantEnvelopeInput,
} from '@palladin/crypto'

export type CanonicalGrantEnvelope = Awaited<ReturnType<typeof buildCanonicalGrantEnvelopeV3>>

const BROWSER_FILL_CHANNELS = GRANT_METHODS.hermes | GRANT_METHODS.playwright

/**
 * GRANULAR grant envelope for the approved methods. Older runtimes cannot open newer payloads, so
 * v4 is produced only for a passkey (Inject only) and v5 only when Hermes or Playwright is approved.
 */
export function buildGrantEnvelope(input: BuildGrantEnvelopeInput): Promise<CanonicalGrantEnvelope> {
  if (input.secret.entryType === 'passkey') return buildCanonicalGrantEnvelopeV4(input)
  return (input.approvedMethods & BROWSER_FILL_CHANNELS) === 0
    ? buildCanonicalGrantEnvelopeV3(input)
    : buildCanonicalGrantEnvelopeV5(input)
}

/** The Entry's stored delivery policy as a Grant binds it; an MCP server (`callOnly`) has no field Grants. */
export function grantDeliveryPolicy(stored: 'standard' | 'execOnly' | 'injectOnly' | 'callOnly') {
  if (stored === 'callOnly') throw new Error('An MCP server has no field Grants')
  return GRANT_DELIVERY_POLICY[stored]
}
