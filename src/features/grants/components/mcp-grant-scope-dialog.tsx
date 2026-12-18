import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '../../../shared/components/button'
import { DialogFooter } from '../../../shared/components/dialog-footer'
import { ModalShell } from '../../../shared/components/modal-shell'
import { McpEntryChangedError, McpRecipientChangedError } from '../../vaults/mcp/mcp-grant-material'
import { useReviewedMcpRevision } from '../../vaults/mcp/use-reviewed-mcp-revision'
import { isMcpScopeComplete } from '../mcp-scope-presentation'
import { McpGrantChangedError, sameMcpScope, useChangeMcpGrantScope, type ShownMcpScope } from '../use-mcp-grants'
import { McpServerScopeFields } from './mcp-server-scope-fields'

export interface McpGrantScopeDialogProps {
  vaultId: string
  entryId: string
  grantId: string
  agent: { id: string; name: string }
  shown: ShownMcpScope
  onClose: () => void
}

export function McpGrantScopeDialog({ vaultId, entryId, grantId, agent, shown, onClose }: McpGrantScopeDialogProps) {
  const { t } = useTranslation()
  const change = useChangeMcpGrantScope()
  const { reviewedRevision, renew } = useReviewedMcpRevision(vaultId, entryId)
  const [scope, setScope] = useState(shown.scope)
  const title = t('mcp.scope.changeTitle', { agent: agent.name })
  const save = () => change.mutate({ vaultId, entryId, grantId, agentId: agent.id, reviewedRevision, shown, scope }, {
    onSuccess: () => { toast.success(t('mcp.scope.changed')); onClose() },
    onError: (error) => {
      if (error instanceof McpEntryChangedError) renew()
      if (error instanceof McpRecipientChangedError) {
        toast.error(t('mcp.access.recipientChanged', { agent: agent.name }))
        return
      }
      toast.error(t(error instanceof McpEntryChangedError ? 'mcp.review.serverChanged' : error instanceof McpGrantChangedError ? 'mcp.scope.changedElsewhere' : 'mcp.scope.changeFailed'))
      // The card behind the dialog now shows the stored scope.
      if (error instanceof McpGrantChangedError) onClose()
    },
  })
  return (
    <ModalShell onClose={change.isPending ? undefined : onClose} ariaLabel={title} title={title} width={460}
      footer={
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onClose} disabled={change.isPending} className="flex-1">{t('grants.cancel')}</Button>
          <Button variant="positive" size="sm" onClick={save} className="flex-[2]"
            disabled={change.isPending || sameMcpScope(scope, shown.scope) || !isMcpScopeComplete(scope)}>
            {change.isPending ? t('vault.entry.detail.saving') : t('vault.entry.detail.save')}
          </Button>
        </DialogFooter>
      }>
      <McpServerScopeFields vaultId={vaultId} entryId={entryId} value={scope} onChange={setScope} disabled={change.isPending} />
    </ModalShell>
  )
}
