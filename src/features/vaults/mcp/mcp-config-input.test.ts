import { describe, expect, it } from 'vitest'
import contract from '../../../shared/crypto/fixtures/mcp-access-client/config-inputs.json'
import { defaultMcpServerName, mcpInputError, parseMcpInput } from './mcp-config-input'

describe('pasted MCP configuration', () => {
  it.each(contract.cases.map((item) => [item.name, item] as const))('reads %s as the contract does', (_name, { input, servers, rejected }) => {
    expect(parseMcpInput(input)).toEqual({ servers, rejected })
  })

  it.each([
    ['', 'empty'], ['not a url', 'invalidUrl'], ['http://mcp.example.com/mcp', 'insecureUrl'], ['https://localhost:8443/mcp', 'localUrl'],
    ['https://192.168.0.10/mcp', 'localUrl'], ['https://user@mcp.example.com/mcp', 'invalidUrl'], ['{"mcpServers":', 'invalidJson'],
    ['{"mcpServers":{}}', 'noRemoteServer'], ['{"mcpServers":{"a":{"command":"npx"}}}', 'noRemoteServer'],
    ['{"mcpServers":{"a":{"url":"https://${HOST}/mcp"}}}', 'placeholder'], ['https://mcp.example.com/mcp', null],
  ])('explains %s with %s', (input, error) => {
    expect(mcpInputError(input, parseMcpInput(input))).toBe(error)
  })

  it('names a server after its service', () => {
    expect(['mcp.posthog.com', 'example.com', 'mcp.eu.linear.app'].map(defaultMcpServerName)).toEqual(['Posthog', 'Example', 'Linear'])
  })
})
