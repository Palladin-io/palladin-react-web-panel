import {
  buildCanonicalGrantEnvelopeV3,
  buildCanonicalGrantEnvelopeV5,
  GRANT_METHODS,
  type BuildGrantEnvelopeInput,
} from '@palladin/crypto'

export type CanonicalGrantEnvelope = Awaited<ReturnType<typeof buildCanonicalGrantEnvelopeV3>>

const BROWSER_FILL_CHANNELS = GRANT_METHODS.hermes | GRANT_METHODS.playwright

/**
 * GRANULAR grant envelope for the approved methods. Runtimes before GrantPayload v5 cannot open a
 * v5 envelope, so v5 is produced only when Hermes or Playwright is approved.
 */
export function buildGranularGrantEnvelope(input: BuildGrantEnvelopeInput): Promise<CanonicalGrantEnvelope> {
  return (input.approvedMethods & BROWSER_FILL_CHANNELS) === 0
    ? buildCanonicalGrantEnvelopeV3(input)
    : buildCanonicalGrantEnvelopeV5(input)
}
