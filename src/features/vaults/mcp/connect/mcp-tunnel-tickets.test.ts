import { describe, expect, it, vi } from 'vitest'
import { mcpTunnelHostCommitmentWithNonce } from '@palladin/crypto-testing'

const postJson = vi.hoisted(() => vi.fn())
vi.mock('../../../../shared/api/client', () => ({ api: { post: vi.fn(() => ({ json: postJson })) } }))

import { api } from '../../../../shared/api/client'
import { issueMcpTunnelTicket, McpTunnelTicketPolicy } from './mcp-tunnel-tickets'

describe('tunnel tickets in the panel', () => {
  it('sends the backend only a commitment to the host and keeps the nonce for the connector', async () => {
    postJson.mockResolvedValueOnce({ ticket: 'a.b.c', expiresAt: '2027-01-01T00:01:00Z' })
    const ticket = await issueMcpTunnelTicket('mcp.posthog.com')
    const [path, options] = vi.mocked(api.post).mock.calls[0] as [string, { json: { hostCommitment: string } }]
    expect(path).toBe('api/mcp-tunnel/tickets')
    expect(Object.keys(options.json)).toEqual(['hostCommitment'])
    expect(JSON.stringify(options)).not.toContain('posthog')
    expect(options.json.hostCommitment).toBe(mcpTunnelHostCommitmentWithNonce('mcp.posthog.com', ticket.nonce))
    expect(ticket.ticket).toBe('a.b.c')
  })

  it('refuses hosts the tunnel would refuse before asking the backend', async () => {
    await expect(issueMcpTunnelTicket('127.0.0.1')).rejects.toThrow()
    await expect(issueMcpTunnelTicket('printer.local')).rejects.toThrow()
  })

  it('grants tickets only during an operation, for its server and at most three other hosts', () => {
    const policy = new McpTunnelTicketPolicy()
    expect(policy.allow('mcp.example.com')).toBe(false)
    const end = policy.begin('mcp.example.com')
    expect(policy.allow('mcp.example.com')).toBe(true)
    expect(['auth.example.com', 'meta.example.com', 'token.example.com'].map(host => policy.allow(host))).toEqual([true, true, true])
    expect(policy.allow('elsewhere.example.com')).toBe(false)
    expect(policy.allow('auth.example.com')).toBe(true)
    end()
    expect(policy.allow('mcp.example.com')).toBe(false)
  })

  it('limits one operation to sixteen tickets', () => {
    const policy = new McpTunnelTicketPolicy()
    policy.begin('mcp.example.com')
    const granted = Array.from({ length: 17 }, () => policy.allow('mcp.example.com'))
    expect(granted.filter(Boolean)).toHaveLength(16)
    expect(granted.at(-1)).toBe(false)
  })
})
