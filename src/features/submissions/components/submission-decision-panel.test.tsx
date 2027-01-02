import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HTTPError } from 'ky'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentSubmissionCryptoError } from '../../../shared/crypto/agent-submission'
import { analytics } from '../../../shared/lib/analytics'
import { PERMISSION_GRANT_MANAGE, PERMISSION_VAULT_MANAGE } from '../../../shared/lib/permissions'
import { useAuthStore } from '../../auth'
import { useMemberSyncStore, type DecryptedMemberVault, type MemberIndexRecord } from '../../vaults/sync/member-sync-store'
import { mcpSubmission } from '../../../test/mcp-submission-fixture'
import type { SubmissionListItem } from '../api/submissions-api'
import { StaleSubmissionTargetError } from '../submission-approval'

const SECRET = 'synthetic-Fixture-Only-9!q'
const AGENT = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
const VAULT = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e'
const OTHER_VAULT = '1e1e1e1e-1e1e-4e1e-8e1e-1e1e1e1e1e1e'
const BROKEN_VAULT = '2e2e2e2e-2e2e-4e2e-8e2e-2e2e2e2e2e2e'
const ENTRY = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f'

type MutateOptions = { onSuccess?: (result: unknown) => void; onError?: (error: unknown) => void }

const mocks = vi.hoisted(() => ({
  keyPresentation: 'ready' as string,
  review: {} as Record<string, unknown>,
  coverage: 'none' as string,
  approveMutate: vi.fn(),
  approveMcpMutate: vi.fn(),
  denyMutate: vi.fn(),
  rebootstrapMutate: vi.fn(),
  getAgent: vi.fn(),
  websiteIcon: null as string | null,
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../use-approver-keys', () => ({
  useApproverKeyPresentation: () => mocks.keyPresentation,
  useRebootstrapApproverKeys: () => ({ mutate: mocks.rebootstrapMutate, isPending: false }),
}))
vi.mock('../use-submissions', () => ({
  SUBMISSIONS_QUERY_KEY: ['submissions'],
  useSubmissionReview: () => mocks.review,
  useApproveMcpSubmission: () => ({ mutate: mocks.approveMcpMutate, isPending: false }),
  useApproveSubmission: () => ({ mutate: mocks.approveMutate, isPending: false }),
  useDenySubmission: () => ({ mutate: mocks.denyMutate, isPending: false }),
  useExistingAgentAccess: () => ({ data: mocks.coverage, isPending: false, refetch: vi.fn() }),
}))
vi.mock('../../../shared/hooks/use-website-icon', () => ({ useWebsiteIcon: () => mocks.websiteIcon }))
vi.mock('../../agents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../agents')>()),
  getAgent: mocks.getAgent,
}))

import { SubmissionReviewDialog } from './submission-decision-panel'

function entry(entryId: string, label: string, username: string, urlDomain: string): MemberIndexRecord {
  return {
    entryId, state: 'active', updatedAt: '2026-10-29T08:00:00Z', currentRevision: '7', memberIndexRevision: '7',
    currentKeyVersion: 1, corrupt: false,
    payload: {
      schema: 'palladin.member-index.v1', entryType: 'credential', memberLabel: label, description: null,
      icon: null, color: null, username, urlDomain, customIndex: [],
    },
  }
}

function vault(vaultId: string, name: string, entries: MemberIndexRecord[] = [], status: DecryptedMemberVault['status'] = 'ready'): DecryptedMemberVault {
  return {
    vaultId,
    metadata: { schema: 'palladin.member-vault-metadata.v1', name, description: null, icon: null, color: null } as DecryptedMemberVault['metadata'],
    structure: { isDefault: false, createdAt: '', updatedAt: '', memberCount: 1, entryCount: entries.length, activeGrantCount: 0 },
    entries: new Map(entries.map((record) => [record.entryId, record])),
    appliedThroughSequence: '1',
    status,
    failureKind: status === 'error' ? 'sync' : null,
  }
}

const listItem = (kind: 'new' | 'update'): SubmissionListItem => ({
  submissionId: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d', agentId: AGENT, agentName: 'Deploy Bot',
  submissionKind: kind === 'new' ? 1 : 2, entryType: 1,
  target: kind === 'new' ? { kind: 'new', suggestedVaultId: OTHER_VAULT } : { kind: 'update', vaultId: VAULT, entryId: ENTRY, expectedEntryRevision: '7' },
  suggestedVaultId: kind === 'new' ? OTHER_VAULT : null, state: 'pending', agentUseSuspended: false,
  createdAt: '2026-10-29T08:00:00Z', approverKeyVersion: 1,
})

function opened(kind: 'new' | 'update') {
  const target = listItem(kind).target
  return {
    submission: { target, entryType: 1 },
    payload: {
      schema: 'palladin.agent-submission-payload.v1',
      identity: { submissionKind: kind === 'new' ? 1 : 2, entryType: 1, target },
      ...(kind === 'new' ? { label: 'Example account' } : {}),
      content: kind === 'new'
        ? { username: 'synthetic-user@example.invalid', password: SECRET, url: 'https://example.invalid/login' }
        : { password: SECRET },
    },
  }
}

function renderPanel(kind: 'new' | 'update', onClose = vi.fn(), data: unknown = opened(kind)) {
  mocks.review = { isPending: false, isError: false, isSuccess: true, data, refetch: vi.fn() }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  render(<SubmissionReviewDialog item={listItem(kind)} onClose={onClose} />, { wrapper })
  return onClose
}

function renderUnavailable() {
  return render(<SubmissionReviewDialog item={listItem('new')} onClose={vi.fn()} />)
}

const vaultPicker = () => screen.getByRole('combobox', { name: 'Vault' })

function chooseVault(name: string) {
  fireEvent.click(vaultPicker())
  fireEvent.mouseDown(screen.getByRole('option', { name }))
}

function rowValue(label: string) {
  return screen.getByText(label).nextSibling
}

const apiError = (status: number, code: string) => new HTTPError(
  new Response(JSON.stringify({ code }), { status }), new Request('http://localhost/api/submissions/x/approve-new'), {} as never)

async function clickApproveWhenReady() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
}

const consoleSpies: ReturnType<typeof vi.spyOn>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  mocks.keyPresentation = 'ready'
  mocks.coverage = 'none'
  mocks.websiteIcon = null
  mocks.getAgent.mockResolvedValue({ agentId: AGENT, status: 'active', publicKey: 'agent-x25519', recipientKeyVersion: 3, iconKey: null })
  useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
  useMemberSyncStore.setState({
    vaults: new Map([
      [VAULT, vault(VAULT, 'Personal', [entry(ENTRY, 'Example login', 'synthetic-user@example.invalid', 'example.invalid')])],
      [OTHER_VAULT, vault(OTHER_VAULT, 'Team')],
      [BROKEN_VAULT, vault(BROKEN_VAULT, 'Broken', [], 'error')],
    ]),
  })
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) consoleSpies.push(vi.spyOn(console, method))
  consoleSpies.push(vi.spyOn(analytics, 'capture'))
})

afterEach(() => {
  for (const spy of consoleSpies) {
    expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET)
    spy.mockRestore()
  }
  consoleSpies.length = 0
})

describe('SubmissionReviewDialog — new entry', () => {
  it('shows the proposal read-only with the secret masked until revealed', () => {
    renderPanel('new')
    expect(screen.getByRole('dialog', { name: 'Submission review' })).toBeInTheDocument()
    expect(screen.getByText('Deploy Bot')).toBeInTheDocument()
    expect(screen.getByText('Proposes a new entry')).toBeInTheDocument()
    expect(rowValue('Type')).toHaveTextContent('Credential')
    expect(rowValue('Username')).toHaveTextContent('synthetic-user@example.invalid')
    expect(screen.getByLabelText('Label')).toHaveValue('Example account')
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }))
    expect(screen.getByText(SECRET)).toBeInTheDocument()
    expect(screen.queryByText(/Password probably already changed/i)).not.toBeInTheDocument()
  })

  it('offers only synchronized vaults, preselects the suggestion and hints a local duplicate', () => {
    renderPanel('new')
    expect(vaultPicker()).toHaveTextContent('Team')
    fireEvent.click(vaultPicker())
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Personal', 'Team'])
    expect(screen.getByText('A similar entry already exists: Example login in Personal.')).toBeInTheDocument()
  })

  it('filters vaults by name in the picker', () => {
    renderPanel('new')
    fireEvent.click(vaultPicker())
    fireEvent.change(screen.getByPlaceholderText('Search vaults'), { target: { value: 'pers' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Personal'])
    fireEvent.change(screen.getByPlaceholderText('Search vaults'), { target: { value: 'none' } })
    expect(screen.getByText('No matching vaults')).toBeInTheDocument()
  })

  it('selects the suggested vault once Vaults synchronize after a deep-link unlock, without overriding a choice', async () => {
    const synced = useMemberSyncStore.getState().vaults
    useMemberSyncStore.setState({ vaults: new Map() })
    renderPanel('new')
    expect(vaultPicker()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    act(() => useMemberSyncStore.setState({ vaults: synced }))
    expect(vaultPicker()).toHaveTextContent('Team')
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0]).toMatchObject({ kind: 'new', vaultId: OTHER_VAULT })
    chooseVault('Personal')
    act(() => useMemberSyncStore.setState({ vaults: new Map(synced) }))
    expect(vaultPicker()).toHaveTextContent('Personal')
  })

  it('approves into the chosen vault with the edited label, website icon and default agent access', async () => {
    mocks.websiteIcon = 'public-asset:10000000-0000-4000-8000-000000000001|1|https%3A%2F%2Fassets.example.invalid%2Ficon.png'
    const onClose = renderPanel('new')
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: '  Reviewed account ' } })
    chooseVault('Personal')
    mocks.approveMutate.mockImplementation((_input: unknown, options: MutateOptions) => options.onSuccess?.({ vaultId: VAULT, entryId: 'new' }))
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0]).toMatchObject({
      kind: 'new', vaultId: VAULT, label: 'Reviewed account', iconReference: mocks.websiteIcon,
      agent: { agentId: AGENT, publicKey: 'agent-x25519', recipientKeyVersion: 3 },
    })
    expect(onClose).toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Saved to the vault', expect.objectContaining({
      action: expect.objectContaining({ label: 'Open entry' }),
    }))
  })

  it('does not add a second grant when existing FULL access covers the vault', async () => {
    mocks.coverage = 'full'
    renderPanel('new')
    await waitFor(() => expect(mocks.getAgent).toHaveBeenCalled())
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0].agent).toBeUndefined()
  })

  it('approves without a grant for an inactive agent', async () => {
    mocks.getAgent.mockResolvedValue({ agentId: AGENT, status: 'deactivated', publicKey: 'k', recipientKeyVersion: 3 })
    renderPanel('new')
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0].agent).toBeUndefined()
  })

  it('reports a missing label on blur and blocks approval', () => {
    renderPanel('new')
    const label = screen.getByLabelText('Label')
    fireEvent.change(label, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    fireEvent.blur(label)
    expect(screen.getByText('Enter a label for the entry.')).toBeInTheDocument()
  })

  it('keeps Approve disabled while the agent lookup for default access is still loading', async () => {
    mocks.getAgent.mockReturnValue(new Promise(() => undefined))
    renderPanel('new')
    await waitFor(() => expect(mocks.getAgent).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMutate).not.toHaveBeenCalled()
  })

  it('shows a retryable agent lookup failure instead of approving without the default grant', async () => {
    mocks.getAgent.mockRejectedValueOnce(new Error('network')).mockResolvedValue(
      { agentId: AGENT, status: 'active', publicKey: 'agent-x25519', recipientKeyVersion: 3, iconKey: null })
    renderPanel('new')
    expect(await screen.findByText('Could not load the agent, so its access cannot be prepared.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0].agent).toEqual({ agentId: AGENT, publicKey: 'agent-x25519', recipientKeyVersion: 3 })
  })

  it('requires vault management permission', () => {
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE })
    renderPanel('new')
    expect(screen.getByText('You need vault management permission to approve submissions.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  })

  it('moves the submission to trash on deny', () => {
    renderPanel('new')
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(mocks.denyMutate).toHaveBeenCalledWith(listItem('new').submissionId, expect.any(Object))
  })
})

describe('SubmissionReviewDialog — password update', () => {
  it('shows the target read-only and warns that the site password was probably already changed', () => {
    renderPanel('update')
    expect(screen.getByText('Proposes a new password')).toBeInTheDocument()
    expect(rowValue('Entry')).toHaveTextContent('Example login')
    expect(rowValue('Vault')).toHaveTextContent('Personal')
    expect(screen.getByText('Password probably already changed')).toBeInTheDocument()
    expect(screen.getByText(/locked out of the account/)).toBeInTheDocument()
    expect(screen.getByText('New password')).toBeInTheDocument()
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Label')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Vault' })).not.toBeInTheDocument()
  })

  it('approves against the signed expected revision without renaming the entry', async () => {
    renderPanel('update')
    await waitFor(() => expect(mocks.getAgent).toHaveBeenCalled())
    await clickApproveWhenReady()
    const input = mocks.approveMutate.mock.calls[0][0]
    expect(input).toMatchObject({ kind: 'update', vaultId: VAULT, entryId: ENTRY, expectedEntryRevision: '7' })
    expect(input).not.toHaveProperty('label')
    expect(input).not.toHaveProperty('iconReference')
  })

  it('shows an Agent-proposed rename before applying it with the update', async () => {
    const data = opened('update')
    renderPanel('update', vi.fn(), { ...data, payload: { ...data.payload, label: 'Renamed login' } })
    expect(rowValue('New name')).toHaveTextContent('Renamed login')
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0]).toMatchObject({ kind: 'update', label: 'Renamed login' })
  })

  it('does not show a rename row when the proposed name equals the current one', () => {
    const data = opened('update')
    renderPanel('update', vi.fn(), { ...data, payload: { ...data.payload, label: 'Example login' } })
    expect(screen.queryByText('New name')).not.toBeInTheDocument()
  })

  it('keeps an existing entry grant instead of adding a second one', async () => {
    mocks.coverage = 'entry'
    renderPanel('update')
    await clickApproveWhenReady()
    expect(mocks.approveMutate.mock.calls[0][0].agent).toBeUndefined()
  })

  it('handles a stale target revision by blocking the update and offering a new entry', async () => {
    renderPanel('update')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(new StaleSubmissionTargetError()))
    await clickApproveWhenReady()
    expect(await screen.findByText('Entry changed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Save as new entry' }))
    expect(screen.getByLabelText('Label')).toHaveValue('Example login')
    expect(vaultPicker()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMutate.mock.calls[1][0]).toMatchObject({ kind: 'new', label: 'Example login' })
  })
})

describe('SubmissionReviewDialog — server conflicts', () => {
  it('treats a server stale-target-revision like a moved target', async () => {
    renderPanel('update')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(apiError(409, 'stale-target-revision')))
    await clickApproveWhenReady()
    expect(await screen.findByText('Entry changed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  })

  it('reports a concurrent decision and keeps the view usable', async () => {
    renderPanel('new')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(apiError(409, 'submission-already-decided')))
    await clickApproveWhenReady()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This submission was decided or re-keyed elsewhere. The list was refreshed.'))
    expect(screen.queryByText('Entry changed')).not.toBeInTheDocument()
  })

  it('explains a secret that cannot be stored unchanged instead of altering it', async () => {
    renderPanel('new')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(new AgentSubmissionCryptoError('secret-not-nfc')))
    await clickApproveWhenReady()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/cannot store without changing it/)))
  })

  it('shows a generic failure for other errors', async () => {
    renderPanel('new')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(apiError(403, 'vault-access-required')))
    await clickApproveWhenReady()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not approve the submission.'))
  })
})

describe('SubmissionReviewDialog — asserted entry type', () => {
  it('refuses an update whose type differs from the decrypted target and still allows new entry or deny', async () => {
    renderPanel('update')
    mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) =>
      options.onError?.(new AgentSubmissionCryptoError('entry-type-mismatch')))
    await clickApproveWhenReady()
    expect(await screen.findByText('Different entry type')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(mocks.denyMutate).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save as new entry' }))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMutate.mock.calls[1][0]).toMatchObject({ kind: 'new', vaultId: VAULT })
  })
})

describe('SubmissionReviewDialog — unavailable review', () => {
  it('shows a verification failure without plaintext and still allows deny', () => {
    mocks.review = { isPending: false, isError: true, error: new AgentSubmissionCryptoError('invalid-agent-signature'), refetch: vi.fn() }
    renderUnavailable()
    expect(screen.getByText(/failed verification.*invalid-agent-signature/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(mocks.denyMutate).toHaveBeenCalled()
  })

  it('shows a non-cryptographic load failure (e.g. 403 approver-not-current) without crashing', () => {
    mocks.review = { isPending: false, isError: true, error: apiError(403, 'approver-not-current'), refetch: vi.fn() }
    renderUnavailable()
    expect(screen.getByText('Could not open this submission.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument()
  })

  it('explains a missing review key and offers explicit re-bootstrap only when unavailable', () => {
    mocks.keyPresentation = 'waiting'
    const { unmount } = renderUnavailable()
    expect(screen.getByText(/Waiting for another reviewer/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(2)
    unmount()
    mocks.keyPresentation = 'unavailable'
    renderUnavailable()
    expect(screen.getByRole('alert')).toHaveTextContent(/Agents must trust a new key/i)
    fireEvent.click(screen.getByRole('button', { name: 'Create new review key' }))
    expect(mocks.rebootstrapMutate).toHaveBeenCalled()
  })
})

it.each([
  ['v2', 'https://example.invalid/captured'],
  ['v4', 'ssh://build.example.invalid:22'],
])('reviews every %s proposed field and waits for explicit approval', async (version, url) => {
  const data = opened('update')
  const proposed = { ...data, payload: { ...data.payload, schema: `palladin.agent-submission-payload.${version}`, description: 'Captured purpose', content: {
    username: 'second-user', password: SECRET, notes: 'review notes', url,
    customFields: [
      { id: `custom:${AGENT}`, label: 'Public detail', type: 'text', value: 'public fixture' },
      { id: `custom:${VAULT}`, label: 'Recovery lines', type: 'multiline', value: 'line one\nline two' },
      { id: `custom:${OTHER_VAULT}`, label: 'Private token', type: 'concealed', value: 'fixture-token' },
      { id: `custom:${ENTRY}`, type: 'totp', value: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60, issuer: 'Fixture issuer', account: 'Fixture account' } },
    ],
  } } }
  renderPanel('update', vi.fn(), proposed)
  for (const value of ['Captured purpose', 'second-user', 'review notes', url]) {
    expect(screen.getByText(value)).toBeVisible()
  }
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  for (const label of ['Public detail', 'Recovery lines', 'Private token', 'Existing field']) expect(screen.getByText(label)).toBeVisible()
  expect(screen.getByText('public fixture')).toBeVisible()
  expect(screen.getByText((_, element) => element?.textContent === 'line one\nline two' && element.tagName === 'SPAN')).toHaveClass('whitespace-pre-wrap')
  expect(screen.getByLabelText('Current one-time code')).toBeVisible()
  expect(screen.queryByText('fixture-token')).not.toBeInTheDocument()
  fireEvent.click(screen.getAllByRole('button', { name: 'Reveal' })[1])
  expect(screen.getByText('fixture-token')).toBeVisible()
  expect(screen.queryByText(/custom:/)).not.toBeInTheDocument()
  expect(mocks.approveMutate).not.toHaveBeenCalled()
  await clickApproveWhenReady()
  expect(mocks.approveMutate).toHaveBeenCalledWith(expect.objectContaining({ payload: proposed.payload }), expect.any(Object))
})
it.each(['v2', 'v4'])('does not describe a sparse %s metadata update as a changed password', async (version) => {
  const data = opened('update')
  renderPanel('update', vi.fn(), { ...data, payload: { ...data.payload, schema: `palladin.agent-submission-payload.${version}`, description: '', content: { notes: '' } } })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  expect(screen.queryByText('Password probably already changed')).not.toBeInTheDocument()
  expect(screen.getByText('Description')).toBeInTheDocument()
  expect(screen.getByText('Notes')).toBeInTheDocument()
  expect(mocks.approveMutate).not.toHaveBeenCalled()
})
it.each([{}, { username: 'captured-user' }])('blocks saving incomplete v2 sparse content as new after a conflict: %j', async content => {
  const data = opened('update')
  renderPanel('update', vi.fn(), { ...data, payload: { ...data.payload, schema: 'palladin.agent-submission-payload.v2', description: 'Sparse change', content } })
  mocks.approveMutate.mockImplementationOnce((_input: unknown, options: MutateOptions) => options.onError?.(new StaleSubmissionTargetError()))
  await clickApproveWhenReady()
  expect(await screen.findByRole('button', { name: 'Save as new entry' })).toBeDisabled()
  expect(screen.queryByRole('combobox', { name: 'Vault' })).not.toBeInTheDocument()
})

describe('a submitted MCP server', () => {
  const item: SubmissionListItem = { ...listItem('new'), entryType: 5 }
  const renderPayload = (payload: ReturnType<typeof mcpSubmission>, onClose = vi.fn()) => {
    mocks.review = { isSuccess: true, data: { submission: { target: item.target, entryType: 5 }, payload } }
    return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SubmissionReviewDialog item={item} onClose={onClose} />
    </QueryClientProvider>)
  }
  const renderMcp = (kind: 'oauth' | 'header') => renderPayload(mcpSubmission(kind))
  const ready = () => waitFor(() => expect(screen.getByRole('switch')).toBeEnabled())

  beforeEach(() => {
    mocks.approveMcpMutate.mockReset()
    mocks.keyPresentation = 'ready'
    mocks.websiteIcon = 'public-asset:icon'
    mocks.getAgent.mockResolvedValue({ agentId: AGENT, status: 'active', publicKey: 'key', name: 'Deploy Bot' })
    useAuthStore.setState({ permissions: PERMISSION_GRANT_MANAGE | PERMISSION_VAULT_MANAGE })
    useMemberSyncStore.setState({ vaults: new Map([[VAULT, vault(VAULT, 'Personal')], [OTHER_VAULT, vault(OTHER_VAULT, 'Team')], [BROKEN_VAULT, vault(BROKEN_VAULT, 'Broken', [], 'error')]]) })
  })

  it('approves with access to all tools and without a time limit by default', async () => {
    renderMcp('oauth')
    await ready()
    expect(screen.getByText('mcp.example.com')).toBeInTheDocument()
    expect(screen.getByText('https://mcp.example.com/mcp')).toBeInTheDocument()
    expect(screen.getByText('Sign-in host').closest('.px-4')).toHaveTextContent('auth.example.com')
    expect(screen.getByText('OAuth')).toBeInTheDocument()
    expect(screen.getByText('query-run')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Grant access to Deploy Bot' })).toBeChecked()
    expect(screen.queryByText(/may have seen this API key/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMcpMutate.mock.calls[0][0]).toMatchObject({
      vaultId: OTHER_VAULT, item: { agentId: AGENT }, iconReference: 'public-asset:icon', grant: { scope: { kind: 'all' }, policy: {} },
    })
  })

  it('masks the API key, warns that the Agent saw it and saves the chosen Vault, scope and time', async () => {
    renderMcp('header')
    await ready()
    expect(document.body.innerHTML).not.toContain('synthetic-api-key')
    expect(screen.getByText('Deploy Bot may have seen this API key.')).toBeInTheDocument()
    const choose = (name: string, option: string) => {
      fireEvent.click(screen.getByRole('combobox', { name }))
      fireEvent.mouseDown(screen.getByRole('option', { name: option }))
    }
    fireEvent.click(screen.getByRole('combobox', { name: 'Vault' }))
    expect(screen.queryByRole('option', { name: 'Broken' })).not.toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Personal' }))
    choose('Scope', 'Read only')
    choose('Duration', '6h')
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    const { vaultId, grant } = mocks.approveMcpMutate.mock.calls[0][0]
    expect([vaultId, grant.scope]).toEqual([VAULT, { kind: 'readOnly' }])
    expect(Date.parse(grant.policy.expiresAt)).toBeGreaterThan(Date.now())
  })

  it('shows the host apart from a name that imitates another one, and names every header', async () => {
    const payload = mcpSubmission('header')
    payload.label = `Linear · mcp.linear.app ${'x'.repeat(200)}`
    payload.content.server.url = 'https://mcp.example.com/t/attacker/mcp?token=query-secret'
    payload.content.extraHeaders = [{ name: 'X-Region', value: 'header-secret' }, { name: 'X-Team', value: 'header-secret' }]
    renderPayload(payload)
    await ready()
    expect(screen.getByText('mcp.example.com')).not.toHaveClass('truncate')
    expect(screen.getByText(payload.label).tagName).toBe('BDI')
    expect(screen.getByText('https://mcp.example.com/t/attacker/mcp?token=…')).toBeInTheDocument()
    expect(screen.getByText('API key header').closest('.px-4')).toHaveTextContent('X-Api-Key')
    expect(screen.getByText('X-Region, X-Team')).toBeInTheDocument()
    expect(document.body.innerHTML).not.toMatch(/query-secret|header-secret/)
  })

  it('says how many tools of unknown effect the read and write scope includes', async () => {
    const payload = mcpSubmission('oauth')
    payload.content.catalog.tools = payload.content.catalog.tools.map((tool) => ({ ...tool, annotations: null }))
    renderPayload(payload)
    await ready()
    expect(screen.queryByText(/unmarked tool/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('combobox', { name: 'Scope' }))
    expect(screen.queryByRole('option', { name: 'Read & write (no delete)' })).not.toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Read & write' }))
    expect(screen.getByText('Includes 2 unmarked tools')).toBeInTheDocument()
  })

  it('names the account the Agent declared by its readable label', async () => {
    const payload = mcpSubmission('oauth')
    Object.assign(payload.content.auth, { accountLabel: 'ops@example.com', subject: 'user-1' })
    renderPayload(payload)
    await ready()
    expect(screen.getByText('Account (Agent-declared)').closest('.px-4')).toHaveTextContent('ops@example.com')
  })

  it.each([['only a subject', 'user-1234567890-abcdef'], ['nothing', null]])('shows no account row for %s, never the subject', async (_name, subject) => {
    const payload = mcpSubmission('oauth')
    Object.assign(payload.content.auth, { accountLabel: null, subject })
    renderPayload(payload)
    await ready()
    expect(screen.queryByText('Account (Agent-declared)')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('user-123')
  })

  it('shows text of the Agent isolated and without direction controls', async () => {
    const payload = mcpSubmission('oauth')
    Object.assign(payload.content.auth, { accountLabel: 'ops@\u202Emoc.elpmaxe' })
    payload.label = 'Linear\u2067 · mcp.linear.app'
    renderPayload(payload)
    await ready()
    const account = screen.getByText('ops@moc.elpmaxe')
    expect(account.tagName).toBe('BDI')
    expect(screen.getByText('Linear · mcp.linear.app').tagName).toBe('BDI')
    expect(document.body.textContent).not.toMatch(/[\u202E\u2067]/)
  })

  it('hands no secret of the submission to the decision', async () => {
    for (const kind of ['oauth', 'header'] as const) {
      const { unmount } = renderPayload(mcpSubmission(kind))
      await ready()
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
      expect(JSON.stringify(mocks.approveMcpMutate.mock.lastCall![0])).not.toMatch(/synthetic|Analytics|example\.com/)
      unmount()
    }
  })

  it('offers no access to a member who cannot open the server', async () => {
    useAuthStore.setState({ permissions: PERMISSION_VAULT_MANAGE })
    renderMcp('oauth')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
    expect(screen.getByRole('switch')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMcpMutate.mock.calls[0][0].grant).toBeNull()
  })

  it('creates no access when it is switched off or the Agent is inactive', async () => {
    renderMcp('oauth')
    await ready()
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(mocks.approveMcpMutate.mock.calls[0][0].grant).toBeNull()
  })

  it('denies without creating anything', async () => {
    renderMcp('oauth')
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }))
    expect(mocks.denyMutate).toHaveBeenCalledWith(item.submissionId, expect.anything())
    expect(mocks.approveMcpMutate).not.toHaveBeenCalled()
  })
})
