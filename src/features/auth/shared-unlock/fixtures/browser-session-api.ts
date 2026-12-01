import native from './session-api-v1.json'

// Native provider fixtures remain byte-for-byte unchanged. The browser adapter
// replaces only the session transport; the signed operation context is shared.
// The native key context predates identity-kdf v3, which is the only profile
// the Web accepts, so operations carry a synthetic v2 profile and X-Wing key.
const v2KeyContext = {
  securityVersion: 2,
  minimumSecurityVersion: 2,
  kdfProfileId: 'identity-argon2id-account-secret-v2',
  publicKey: Buffer.from(new Uint8Array(1216).fill(0x33)).toString('base64url'),
}

export default {
  ...native,
  responses: native.responses.map(fixture => {
    if (fixture.type === 'operation') {
      const body = fixture.body as typeof fixture.body & { keyContext: Record<string, unknown> }
      return { ...fixture, body: { ...body, keyContext: { ...body.keyContext, ...v2KeyContext } } }
    }
    if (fixture.type !== 'commit') return fixture
    const body = fixture.body as typeof fixture.body & { session: { refreshToken: string } }
    const session = Object.fromEntries(Object.entries(body.session).filter(([name]) => name !== 'refreshToken'))
    return { ...fixture, body: { ...body, session: { ...session, sessionId: '11111111-1111-4111-8111-111111111111' } } }
  }),
}
