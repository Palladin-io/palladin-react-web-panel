import { createFileRoute } from '@tanstack/react-router'
import { SecurityPage } from '../../features/auth'
import { ApproverKeySection } from '../../features/submissions'
import { AllKeysZone } from '../../features/vaults'

export const Route = createFileRoute('/_authenticated/settings/security')({
  component: SecuritySettingsRoute,
})

function SecuritySettingsRoute() {
  return <SecurityPage><ApproverKeySection /><AllKeysZone /></SecurityPage>
}
