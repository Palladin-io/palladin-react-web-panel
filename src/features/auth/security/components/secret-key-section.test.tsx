import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SecretKeySection } from './secret-key-section'

const getAccount = vi.hoisted(() => vi.fn())
const stored = vi.hoisted(() => ({ data: false as boolean | undefined }))
const removeAccount = vi.hoisted(() => vi.fn())

vi.mock('../../../../shared/api/account-api', async (importActual) => ({
  ...(await importActual<typeof import('../../../../shared/api/account-api')>()),
  getAccount,
}))
vi.mock('../../hooks/use-secret-key', () => ({
  useDeviceSecretKeyStatus: () => stored,
  useRemoveAccountFromBrowser: () => ({ mutate: removeAccount, isPending: false }),
}))

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SecretKeySection />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  getAccount.mockReset().mockResolvedValue({ userId: 'user-1', kdf: {} })
  removeAccount.mockReset()
})

it('offers add phone, kit download and account removal when the Secret Key is on this browser', async () => {
  stored.data = true
  renderSection()
  expect(await screen.findByRole('button', { name: /add a phone/i })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /download emergency kit/i })).toBeInTheDocument()
  expect(screen.getByText('Remove account from this browser')).toBeInTheDocument()
})

it('removes the account from this browser only after confirmation', async () => {
  stored.data = true
  renderSection()
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
  expect(removeAccount).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: /remove account from this browser\?/i })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
  expect(removeAccount).toHaveBeenCalledWith('user-1')
})

it('renders no empty action footer when the Secret Key is not on this browser', async () => {
  stored.data = false
  renderSection()
  const section = (await screen.findByRole('heading', { name: /secret key/i })).closest('section')!
  expect(screen.getByText(/not on this browser/i)).toBeInTheDocument()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(section.querySelector('.border-t')).toBeNull()
})
