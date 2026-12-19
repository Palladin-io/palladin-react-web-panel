import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { handOverMcpServer, type McpHandover, type McpHandoverResult } from './mcp-extension-handover'

/** Continues a connection in the extension. Any other outcome stays in `failure` for {@link McpHandoverNotice}. */
export function useMcpHandover(onAccepted?: () => void) {
  const { t } = useTranslation()
  const [isPending, setIsPending] = useState(false)
  const [failure, setFailure] = useState<Exclude<McpHandoverResult, 'accepted'> | null>(null)
  async function handOver(handover: McpHandover) {
    setIsPending(true)
    const result = await handOverMcpServer(handover)
    setIsPending(false)
    setFailure(result === 'accepted' ? null : result)
    if (result !== 'accepted') return
    toast.success(t('mcp.create.handedOff'))
    onAccepted?.()
  }
  return { handOver, isPending, failure }
}
