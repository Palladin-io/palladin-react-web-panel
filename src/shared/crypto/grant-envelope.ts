import { buildCanonicalGrantEnvelopeV3, buildCanonicalGrantEnvelopeV4, GRANT_DELIVERY_POLICY } from '@palladin/crypto'

type GrantEnvelopeInput = Parameters<typeof buildCanonicalGrantEnvelopeV3>[0]

/** GrantPayload v4 carries a passkey for Inject only; every other grantable type uses v3. */
export function buildGrantEnvelope(input: GrantEnvelopeInput): ReturnType<typeof buildCanonicalGrantEnvelopeV3> {
  return input.secret.entryType === 'passkey' ? buildCanonicalGrantEnvelopeV4(input) : buildCanonicalGrantEnvelopeV3(input)
}

/** The Entry's stored delivery policy as a Grant binds it; an MCP server (`callOnly`) has no field Grants. */
export function grantDeliveryPolicy(stored: 'standard' | 'execOnly' | 'injectOnly' | 'callOnly') {
  if (stored === 'callOnly') throw new Error('An MCP server has no field Grants')
  return GRANT_DELIVERY_POLICY[stored]
}
