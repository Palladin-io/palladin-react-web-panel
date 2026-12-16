import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ErrorState } from '../../../../shared/components/error-state'
import type { McpToolClassification } from '../../../../shared/crypto/mcp-server'
import { PERMISSION_GRANT_MANAGE } from '../../../../shared/lib/permissions'
import { useAuthStore } from '../../../auth'
import { useClassifyMcpTool } from '../use-mcp-policy'
import type { McpServerDetail, McpToolView } from '../use-mcp-server'
import { McpToolBrowser } from './mcp-tool-browser'

export function McpToolsTab({ server, onReload }: { server: McpServerDetail; onReload: () => void }) {
  const { t } = useTranslation()
  const canClassify = useAuthStore((state) => (state.permissions & PERMISSION_GRANT_MANAGE) !== 0)
  const classify = useClassifyMcpTool(server)
  if (!server.tools) return <ErrorState message={t('vault.entry.detail.loadError')} onRetry={onReload} />

  const handleClassify = (tool: McpToolView, access: McpToolClassification | null) => classify.mutate({ tool, access }, {
    onSuccess: () => toast.success(<Trans i18nKey="mcp.access.changedToast"
      values={{ tool: tool.name, from: t(`mcp.access.${tool.access}`), to: t(`mcp.access.${access ?? tool.serverAccess}`) }}
      components={{ b: <strong className="font-semibold" /> }} />),
    onError: () => toast.error(t('mcp.access.changeFailed')),
  })
  return <McpToolBrowser tools={server.tools} skippedToolCount={server.skippedToolCount}
    onClassify={canClassify ? handleClassify : undefined}
    classifyingTool={classify.isPending ? classify.variables.tool.name : null} />
}
