import { randomUuid } from '../../../shared/crypto/random-uuid'

const CHANNEL = 'palladin.mcp.handover.v1'
const MAX_NAME_LENGTH = 256

/**
 * What the extension gets: an address and a name, or opaque IDs of a saved server. A header, key, token or
 * pasted configuration has no field here.
 */
export type McpHandover =
  | { type: 'add'; server: { url: string; name: string } }
  | { type: 'open'; vaultId: string; entryId: string; purpose: 'reconnect' | 'edit' }

export type McpHandoverResult = 'accepted' | 'locked' | 'unavailable' | 'notInstalled' | 'unknown'

const ANSWERS = { status: ['ready', 'locked', 'unavailable'], handover: ['accepted', 'locked', 'unavailable'] } as const

/** Offers the server to the Palladin extension, which checks the sender itself and asks the member before it connects. */
export async function handOverMcpServer(handover: McpHandover): Promise<McpHandoverResult> {
  const status = await ask({ type: 'status' }, ANSWERS.status, 3_000)
  if (status === null) return 'notInstalled'
  if (status !== 'ready') return status
  const message = handover.type === 'add'
    ? { type: handover.type, server: { url: handover.server.url, name: handover.server.name.slice(0, MAX_NAME_LENGTH) } }
    : { type: handover.type, vaultId: handover.vaultId, entryId: handover.entryId, purpose: handover.purpose }
  return await ask(message, ANSWERS.handover, 10_000) ?? 'unknown'
}

function ask<T extends string>(message: Record<string, unknown>, answers: readonly T[], timeout: number): Promise<T | null> {
  return new Promise((resolve) => {
    const requestId = randomUuid()
    const timer = window.setTimeout(() => finish(null), timeout)
    function finish(status: T | null) {
      window.clearTimeout(timer)
      window.removeEventListener('message', receive)
      resolve(status)
    }
    function receive(event: MessageEvent<unknown>) {
      if (event.source !== window || event.origin !== window.location.origin) return
      const { data } = event
      if (typeof data !== 'object' || data === null) return
      const response = data as Record<string, unknown>
      if (response.channel !== CHANNEL || response.type !== 'response' || response.requestId !== requestId) return
      const status = answers.find((answer) => answer === response.status)
      if (status) finish(status)
    }
    window.addEventListener('message', receive)
    window.postMessage({ channel: CHANNEL, requestId, ...message }, window.location.origin)
  })
}
