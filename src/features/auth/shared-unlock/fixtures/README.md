`session-api-v1.json` is an unchanged copy of
`contracts/shared-unlock/v1/session-api-fixtures.json` from Palladin protocol
commit `942f3bb9c416f6df8db94fd1c72c81c3602bd93b`
([PR #18](https://github.com/Palladin-io/palladin-protocol/pull/18)).
All values are deterministic synthetic data, including invalid placeholder tokens.
SHA-256: `fe83534c9636f44243b5421ab28e173b11ec386898ae7e6b7b27ff5c329250f8`.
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
