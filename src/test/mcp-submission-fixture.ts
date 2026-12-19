import type { McpSubmissionPayload } from '../shared/crypto/mcp-create'

const TOOLS: McpSubmissionPayload['content']['catalog']['tools'] = [
  { name: 'flag-delete', title: null, description: 'Deletes a flag', inputSchema: null, outputSchema: null, annotations: { destructiveHint: true }, reduced: null },
  { name: 'query-run', title: null, description: 'Runs a query', inputSchema: null, outputSchema: null, annotations: { readOnlyHint: true }, reduced: null },
]

/** A synthetic opened MCP submission; the values are invalid outside tests. */
export function mcpSubmission(kind: 'oauth' | 'header') {
  const common = { server: { url: 'https://mcp.example.com/mcp', host: 'mcp.example.com' }, extraHeaders: [],
    catalog: { protocolVersion: '2026-07-28', tools: TOOLS, skippedToolCount: 1 } }
  const content: McpSubmissionPayload['content'] = kind === 'header'
    ? { ...common, auth: { kind, headerName: 'X-Api-Key', prefix: '' }, apiKey: { value: 'synthetic-api-key' } }
    : { ...common, auth: { kind, issuer: 'https://auth.example.com', resource: 'https://mcp.example.com/mcp', scopes: ['mcp'],
      preRegisteredClient: null, subject: 'synthetic-user-1', accountLabel: null }, tokenState: {
      schema: 'palladin.mcp-token-state.v1', issuer: 'https://auth.example.com', serverOrigin: 'https://mcp.example.com', clientId: 'synthetic-client',
      clientSecret: null, accessToken: 'synthetic-access-token', accessTokenExpiresAt: '2026-12-16T12:00:00Z', refreshToken: 'synthetic-refresh-token',
      refreshTokenExpiresAt: null, obtainedAt: '2026-12-16T11:00:00Z', scopes: ['mcp'], subject: 'synthetic-user-1' } }
  return { schema: 'palladin.agent-submission-payload.v3', identity: { entryType: 5 } as Record<string, unknown>, label: 'Analytics', content }
}
