import { useAuthStore } from '../stores/auth-store'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { RegisterPage } from './register-page'

const SAMPLE_WORDS = [
  'alpha',
  'bravo',
  'charlie',
  'delta',
  'echo',
  'foxtrot',
  'golf',
  'hotel',
  'india',
  'juliet',
  'kilo',
  'lima',
  'mike',
  'nova',
  'oscar',
  'papa',
  'quebec',
  'romeo',
  'sierra',
  'tango',
  'ultra',
  'victor',
  'whisky',
  'xray',
]

const navigateMock = vi.hoisted(() => vi.fn())
const registerState = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  Link: ({ children, to, search, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; search?: { redirect?: string } }) => (
    <a {...props} href={to + (search?.redirect ? `?redirect=${encodeURIComponent(search.redirect)}` : '')}>{children}</a>
  ),
}))
vi.mock('../hooks/use-register', () => ({ useRegister: () => registerState }))
vi.mock('../../../shared/lib/mnemonic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/lib/mnemonic')>()
  return { ...actual, generateRecoveryMnemonic: () => SAMPLE_WORDS }
})
vi.mock('../../../shared/lib/hibp', () => ({
  checkPasswordPwned: vi.fn().mockResolvedValue(null),
}))
const pdfMocks = vi.hoisted(() => ({
  create: vi.fn().mockResolvedValue(new Blob(['%PDF'])),
  download: vi.fn(),
}))
vi.mock('../../../shared/lib/emergency-kit-pdf', () => ({
  createEmergencyKitPdf: pdfMocks.create,
  downloadEmergencyKit: pdfMocks.download,
}))
const KIT = { email: 'user@example.com', secretKey: 'PSK2-AAAAAA-BBBBBB', qrPayload: 'palladin-kit:v1:x.y' }
vi.mock('../../../shared/lib/analytics', () => ({
  analytics: { capture: vi.fn() },
}))
beforeEach(() => {
  pdfMocks.download.mockClear()
  useAuthStore.getState().logout()
  navigateMock.mockReset()
  registerState.mutate.mockReset()
  registerState.isPending = false
})

async function reachRecoveryConfirmation(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^email$/i), 'user@example.com')
  await user.type(screen.getByLabelText(/^master password$/i), 'StrongPass123!')
  await user.type(screen.getByLabelText(/^confirm master password$/i), 'StrongPass123!')
  await user.click(screen.getByRole('button', { name: /^continue$/i }))

  const saved = await screen.findByRole('checkbox', { name: /saved my recovery key/i })
  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(screen.getByRole('alert')).toHaveTextContent(/confirm that your recovery key is saved/i)
  await user.click(saved)
  await user.click(screen.getByRole('button', { name: /^continue$/i }))

  const inputs = await screen.findAllByLabelText(/^word #\d+$/i)
  expect(inputs).toHaveLength(3)
  return inputs
}

async function completeEmergencyKit(user: ReturnType<typeof userEvent.setup>) {
  const secretKey = await screen.findByRole('list', { name: /secret key/i })
  expect(within(secretKey).getAllByRole('listitem').map((group) => group.textContent).join('-')).toBe(KIT.secretKey)
  const saved = screen.getByRole('checkbox', { name: /saved my emergency kit/i })
  expect(saved).toBeDisabled()
  await user.click(screen.getByRole('button', { name: /^continue$/i }))
  expect(navigateMock).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: /download pdf/i }))
  expect(pdfMocks.download).toHaveBeenCalledOnce()
  await user.click(saved)
  await user.click(screen.getByRole('button', { name: /^continue$/i }))
}

async function enterRequestedWords(
  user: ReturnType<typeof userEvent.setup>,
  inputs: HTMLElement[],
) {
  for (const input of inputs) {
    const index = Number(input.id.replace('recovery-word-', ''))
    await user.type(input, SAMPLE_WORDS[index])
  }
}

it('requires recovery words and resumes normal auth guards after registration', async () => {
  registerState.mutate.mockImplementation((_input: unknown, options: { onSuccess: (kit: typeof KIT) => void }) => options.onSuccess(KIT))
  const user = userEvent.setup()
  render(<RegisterPage />)

  const inputs = await reachRecoveryConfirmation(user)
  await enterRequestedWords(user, inputs)

  await user.click(screen.getByRole('button', { name: /verify & complete setup/i }))

  expect(registerState.mutate).toHaveBeenCalledWith(
    {
      email: 'user@example.com',
      masterPassword: 'StrongPass123!',
      recoveryMnemonic: SAMPLE_WORDS,
    },
    expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
  )
  await completeEmergencyKit(user)
  expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
})

it('shows the registration error on the recovery confirmation step', async () => {
  registerState.mutate.mockImplementation(
    (_input: unknown, options: { onError: (error: Error) => void }) => {
      options.onError(new Error('Registration failed'))
    },
  )
  const user = userEvent.setup()
  render(<RegisterPage />)

  const inputs = await reachRecoveryConfirmation(user)
  await enterRequestedWords(user, inputs)
  await user.click(screen.getByRole('button', { name: /verify & complete setup/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /couldn't create your account/i,
  )
})

it('returns to a clean sharing route after registration and preserves it when switching to login', async () => {
  registerState.mutate.mockImplementation((_input: unknown, options: { onSuccess: (kit: typeof KIT) => void }) => options.onSuccess(KIT))
  const user = userEvent.setup()
  const destination = '/share/00112233-4455-4677-8899-aabbccddeeff'
  render(<RegisterPage redirectTo={`${destination}?access=synthetic#key=synthetic`} />)
  expect(screen.getByRole('link', { name: /^sign in$/i })).toHaveAttribute('href', `/login?redirect=${encodeURIComponent(destination)}`)
  const inputs = await reachRecoveryConfirmation(user)
  await enterRequestedWords(user, inputs)
  await user.click(screen.getByRole('button', { name: /verify & complete setup/i }))
  await completeEmergencyKit(user)
  expect(navigateMock).toHaveBeenCalledWith({ href: destination })
})

it('never forwards an external return through registration or its login link', async () => {
  registerState.mutate.mockImplementation((_input: unknown, options: { onSuccess: (kit: typeof KIT) => void }) => options.onSuccess(KIT))
  const user = userEvent.setup()
  render(<RegisterPage redirectTo="https://attacker.example/" />)
  expect(screen.getByRole('link', { name: /^sign in$/i })).toHaveAttribute('href', '/login')
  const inputs = await reachRecoveryConfirmation(user)
  await enterRequestedWords(user, inputs)
  await user.click(screen.getByRole('button', { name: /verify & complete setup/i }))
  await completeEmergencyKit(user)
  expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
})

it('routes a restored peer session to Unlock while preserving its destination', () => {
  render(<RegisterPage redirectTo="/vaults" />)
  act(() => { useAuthStore.setState({ accessToken: 'restored-access', sessionId: 'restored-session' }) })
  expect(navigateMock).toHaveBeenCalledExactlyOnceWith({ to: '/unlock', search: { redirect: '/vaults' }, replace: true })
})
it('leaves navigation owned by an active registration', () => {
  registerState.isPending = true
  render(<RegisterPage />)
  act(() => { useAuthStore.setState({ accessToken: 'registration-access', sessionId: 'registration-session' }) })
  expect(navigateMock).not.toHaveBeenCalled()
})
