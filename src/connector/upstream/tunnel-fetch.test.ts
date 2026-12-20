import { beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())
vi.mock('@palladin/crypto/mcp-tunnel', () => ({ createMcpTunnelFetch: vi.fn(() => send) }))

import { createMcpTunnelFetch } from '@palladin/crypto/mcp-tunnel'
import { tunnelFetch } from './tunnel-fetch'

const requestTicket = vi.fn()

beforeEach(() => { send.mockReset(); requestTicket.mockReset() })

describe('fetch over the blind tunnel', () => {
  it('passes the request to the tunnel with the panel as the ticket source', async () => {
    send.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    const fetcher = tunnelFetch('wss://tunnel.example.test/v1', requestTicket)
    const response = await fetcher('https://mcp.example.com/mcp', { method: 'POST', headers: { Accept: 'application/json' }, body: '{}' })
    expect(response.status).toBe(200)
    expect(vi.mocked(createMcpTunnelFetch)).toHaveBeenCalledWith({ tunnelUrl: 'wss://tunnel.example.test/v1', requestTicket })
    expect(send).toHaveBeenCalledWith('https://mcp.example.com/mcp', { method: 'POST', headers: { Accept: 'application/json' }, body: '{}' })
  })

  it('refuses a redirect like a browser fetch with redirect: error', async () => {
    send.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example.com/' } }))
    const fetcher = tunnelFetch('wss://tunnel.example.test/v1', requestTicket)
    await expect(fetcher('https://mcp.example.com/mcp', { redirect: 'error' })).rejects.toBeInstanceOf(TypeError)
  })

  it('refuses methods and bodies the tunnel does not carry', async () => {
    const fetcher = tunnelFetch('wss://tunnel.example.test/v1', requestTicket)
    await expect(fetcher('https://mcp.example.com/mcp', { method: 'PUT' })).rejects.toBeInstanceOf(TypeError)
    await expect(fetcher('https://mcp.example.com/mcp', { method: 'POST', body: new Blob(['x']) })).rejects.toBeInstanceOf(TypeError)
    expect(send).not.toHaveBeenCalled()
  })
})
