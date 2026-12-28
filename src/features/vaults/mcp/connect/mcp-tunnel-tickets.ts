import { api } from '../../../../shared/api/client'
import { commitToMcpTunnelHost } from '../../../../shared/crypto/mcp-tunnel'

/** At most this many tunnel connections per operation the member started: an OAuth sign-in needs about ten. */
const TICKETS_PER_OPERATION = 16
/**
 * Hosts other than the operation's server: its resource metadata, authorization server and endpoints. The panel
 * cannot check them, because only the connector reads the documents that name them; the bound limits where a
 * compromised connector could send data during one operation (contract CVT-865 §14.8).
 */
const OTHER_HOSTS_PER_OPERATION = 3

export interface McpTunnelTicket { ticket: string; nonce: string }

/** `POST api/mcp-tunnel/tickets`: the backend receives only the commitment, never the host. */
export async function issueMcpTunnelTicket(host: string): Promise<McpTunnelTicket> {
  const { hostCommitment, nonce } = commitToMcpTunnelHost(host)
  const { ticket } = await api.post('api/mcp-tunnel/tickets', { json: { hostCommitment } }).json<{ ticket: string }>()
  return { ticket, nonce }
}

interface Operation { server: string; others: Set<string>; tickets: number }

/** Which tunnel tickets the panel hands to the connector: only while an operation the panel started is running. */
export class McpTunnelTicketPolicy {
  private readonly operations = new Map<number, Operation>()
  private lastId = 0

  /** Returns the function that ends the operation. */
  begin(server: string): () => void {
    const id = ++this.lastId
    this.operations.set(id, { server, others: new Set(), tickets: 0 })
    return () => { this.operations.delete(id) }
  }

  allow(host: string): boolean {
    const running = [...this.operations.values()].filter(operation => operation.tickets < TICKETS_PER_OPERATION)
    const operation = running.find(candidate => candidate.server === host)
      ?? running.find(candidate => candidate.others.has(host))
      ?? running.find(candidate => candidate.others.size < OTHER_HOSTS_PER_OPERATION)
    if (!operation) return false
    if (operation.server !== host) operation.others.add(host)
    operation.tickets++
    return true
  }
}
