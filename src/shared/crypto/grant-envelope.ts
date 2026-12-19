import {
  buildCanonicalGrantEnvelopeV3,
  buildCanonicalGrantEnvelopeV4,
  GRANT_METHODS,
  type BuildGrantEnvelopeInput,
} from '@palladin/crypto'

export type CanonicalGrantEnvelope = Awaited<ReturnType<typeof buildCanonicalGrantEnvelopeV4>>

const BROWSER_FILL_CHANNELS = GRANT_METHODS.hermes | GRANT_METHODS.playwright

/**
 * GRANULAR grant envelope for the approved methods. Runtimes before GrantPayload v4 cannot open a
 * v4 envelope, so v4 is produced only when Hermes or Playwright is approved.
 */
export function buildGranularGrantEnvelope(input: BuildGrantEnvelopeInput): Promise<CanonicalGrantEnvelope> {
  return (input.approvedMethods & BROWSER_FILL_CHANNELS) === 0
    ? buildCanonicalGrantEnvelopeV3(input)
    : buildCanonicalGrantEnvelopeV4(input)
}
