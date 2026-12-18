import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ErrorState } from '../../../../shared/components/error-state'
import type { McpToolClassification } from '../../../../shared/crypto/mcp-server'
import { PERMISSION_GRANT_MANAGE } from '../../../../shared/lib/permissions'
import { useAuthStore } from '../../../auth'
import { SectionHeader } from '../../components/section-header'
import { useDecideMcpCatalog } from '../use-decide-mcp-catalog'
import { useClassifyMcpTool } from '../use-mcp-policy'
import type { McpServerDetail, McpToolView } from '../use-mcp-server'
import { McpCatalogChangeReview } from './mcp-catalog-change-review'
import { McpToolBrowser } from './mcp-tool-browser'

export function McpToolsTab({ server, onReload }: { server: McpServerDetail; onReload: () => void }) {
  const { t } = useTranslation()
  const canManageAccess = useAuthStore((state) => (state.permissions & PERMISSION_GRANT_MANAGE) !== 0) && !server.olderThanSeen
  const classify = useClassifyMcpTool(server)
  const decision = useDecideMcpCatalog(server)
  if (!server.tools) return <ErrorState message={t('vault.entry.detail.loadError')} onRetry={onReload} />

  const handleClassify = (tool: McpToolView, access: McpToolClassification | null) => classify.mutate({ tool, access }, {
    onSuccess: () => toast.success(<Trans i18nKey="mcp.access.changedToast"
      values={{ tool: tool.name, from: t(`mcp.access.${tool.access}`), to: t(`mcp.access.${access ?? tool.serverAccess}`) }}
      components={{ b: <strong className="font-semibold" /> }} />),
    onError: () => toast.error(t('mcp.access.changeFailed')),
  })
  const change = server.catalogChange
  const browser = <McpToolBrowser tools={server.tools} skippedToolCount={server.skippedToolCount}
    onClassify={canManageAccess ? handleClassify : undefined}
    classifyingTool={classify.isPending ? classify.variables.tool.name : null} />
  if (!change) return browser
  return (
    <div className="flex flex-col gap-3.5">
      <McpCatalogChangeReview server={server} change={change} onReload={onReload}
        replacement={canManageAccess ? decision.replacement : undefined} decision={canManageAccess ? decision : undefined} />
      <section className="flex flex-col gap-2">
        <SectionHeader>{t('mcp.catalog.approvedTitle')}</SectionHeader>
        {browser}
      </section>
    </div>
  )
}
