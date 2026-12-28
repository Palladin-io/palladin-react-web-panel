/** The blind MCP tunnel's host commitment (contract CVT-865 §14.1): the backend signs it without learning the host. */
import { mcpTunnelHostCommitment, type McpTunnelHostCommitment } from '@palladin/crypto'

/** Throws `McpTunnelError` `host-rejected` for an IP literal, a local name or a malformed host. */
export function commitToMcpTunnelHost(host: string): McpTunnelHostCommitment {
  return mcpTunnelHostCommitment(host)
}
