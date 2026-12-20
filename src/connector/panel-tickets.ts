/** Tunnel tickets come from the panel, which holds the Palladin session and decides per operation (contract §14.6). */
import type { McpTunnelTicket } from '@palladin/crypto/mcp-tunnel'
import type { McpTunnelTicketAnswer, McpTunnelTicketAsk } from '../shared/mcp-connector/protocol'

export class PanelTickets {
  private port: MessagePort | null = null
  private lastId = 0
  private readonly waiting = new Map<number, { resolve(ticket: McpTunnelTicket): void; reject(error: unknown): void }>()

  attach(port: MessagePort): void {
    this.port = port
  }

  /** True when `data` was the answer to a ticket request. */
  handle(data: unknown): boolean {
    const answer = data as Partial<McpTunnelTicketAnswer> | null
    if (answer?.kind !== 'tunnel-ticket' || typeof answer.id !== 'number') return false
    const call = this.waiting.get(answer.id)
    this.waiting.delete(answer.id)
    if ('ticket' in answer && typeof answer.ticket === 'string' && typeof answer.nonce === 'string') {
      call?.resolve({ ticket: answer.ticket, nonce: answer.nonce })
    } else {
      call?.reject(new Error('refused'))
    }
    return true
  }

  request(host: string): Promise<McpTunnelTicket> {
    const port = this.port
    if (!port) return Promise.reject(new Error('no panel'))
    const id = ++this.lastId
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      port.postMessage({ kind: 'tunnel-ticket', id, host } satisfies McpTunnelTicketAsk)
    })
  }
}
