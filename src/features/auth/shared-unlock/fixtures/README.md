`session-api-v2.json` is an unchanged copy of
`contracts/shared-unlock/v2/session-api-fixtures.json` from Palladin protocol
commit `5b97f3a120c05ec45ffe1413af59844fdb7d72a3`.
All values are deterministic synthetic data, including invalid placeholder tokens.
SHA-256: `b6ae30d8d299e5c72f646012be31775cabef3b9cb443c28ca740ab31f6ba9399`.
Gitleaks exempts only this exact file from its generic-api-key heuristic, matching
the existing deterministic-vector policy; other detection rules remain enabled.

The current Web adapters exercise both preference responses, all four authorization
responses, both operation responses and all 32 commit response shapes (40 of 47
variants). The seven link responses remain for the upcoming coordinator; no link
consumer conformance or end-to-end browser handoff is claimed by these tests. Identity remains the
authority for its domain invariants; Web tests enforce contract compatibility
without adding duplicate runtime response validators.

`browser-session-api.ts` is a test-only adapter. Operation responses carry the
fixture's own identity-kdf v3 key context (security version 2, X-Wing public
key), the only profile the Web accepts. For browser commit responses it
removes the native `refreshToken` field and supplies a synthetic logical
`sessionId`. The original JSON remains unchanged to preserve native consumer
contract evidence. Browser transport tests separately assert cookie credentials,
CSRF headers and no raw refresh token in ordinary requests or responses.
