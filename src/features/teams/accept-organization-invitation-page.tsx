import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { hasApiErrorKey } from '../../shared/api/error-response'
import { AuthStepShell } from '../../shared/components/auth-step-shell'
import { Button } from '../../shared/components/button'
import { clearPushTokenOnLogout } from '../notifications'
import { logoutAndReload } from '../auth'
import { useAcceptOrganizationInvitation } from './use-accept-organization-invitation'

type AcceptError =
  | 'invalid'
  | 'emailMismatch'
  | 'seatLimit'
  | 'alreadyMember'
  | 'unavailable'
  | 'generic'

interface AcceptOrganizationInvitationPageProps {
  token?: string
}

const ERROR_KEYS: Record<Exclude<AcceptError, 'generic'>, string[]> = {
  invalid: [
    'organization-invitation-invalid',
    'organization-invitation-expired',
  ],
  emailMismatch: ['organization-invitation-email-mismatch'],
  seatLimit: ['organization-seat-limit-reached'],
  alreadyMember: ['organization-member-exists'],
  unavailable: [
    'organization-invitation-role-unassignable',
    'organization-role-grant-manage-cutover-unavailable',
  ],
}

async function classifyAcceptError(error: unknown): Promise<AcceptError> {
  for (const [kind, keys] of Object.entries(ERROR_KEYS) as Array<
    [Exclude<AcceptError, 'generic'>, string[]]
  >) {
    for (const key of keys) {
      if (
        await hasApiErrorKey(error, key)
        || await hasApiErrorKey(error, `errors.backend.${key}`)
      ) {
        return kind
      }
    }
  }
  return 'generic'
}

export function AcceptOrganizationInvitationPage({
  token,
}: AcceptOrganizationInvitationPageProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const accept = useAcceptOrganizationInvitation()
  const [error, setError] = useState<AcceptError | null>(null)

  const handleAccept = () => {
    if (!token) return
    setError(null)
    accept.mutate(token, {
      onError: async (cause) => setError(await classifyAcceptError(cause)),
    })
  }

  const handleDifferentAccount = () => {
    const redirect = token
      ? `/invitations/accept?token=${encodeURIComponent(token)}`
      : '/invitations/accept'
    const destination = `/login?redirect=${encodeURIComponent(redirect)}`
    void logoutAndReload(destination, clearPushTokenOnLogout)
  }

  if (accept.isSuccess) {
    return (
      <AuthStepShell
        title={t('team.invitationAccept.successTitle')}
        actions={<Button variant="accent" size="sm"
          onClick={() => navigate({ to: '/unlock', search: { redirect: '/' } })}>
          {t('team.invitationAccept.openOrganization')}
        </Button>}
      />
    )
  }

  const invalidLink = !token
  const errorKey = invalidLink ? 'invalid' : error

  return (
    <AuthStepShell
      title={t(errorKey ? 'team.invitationAccept.errorTitle' : 'team.invitationAccept.title')}
      message={t(errorKey ? `team.invitationAccept.errors.${errorKey}` : 'team.invitationAccept.confirmHint')}
      actions={errorKey === 'emailMismatch'
        ? <Button variant="accent" size="sm" onClick={handleDifferentAccount}>
          {t('team.invitationAccept.useDifferentAccount')}
        </Button>
        : errorKey === 'generic' || !errorKey
          ? <Button variant="accent" size="sm" onClick={handleAccept} disabled={accept.isPending}>
            {errorKey ? t('team.invitationAccept.retry')
              : accept.isPending ? t('team.invitationAccept.accepting') : t('team.invitationAccept.accept')}
          </Button>
          : undefined}
    />
  )
}
