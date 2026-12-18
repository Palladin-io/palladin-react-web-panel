import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { EnterRecoveryKeyStep } from './enter-recovery-key-step'

vi.mock('../../../shared/lib/analytics', () => ({ analytics: { capture: vi.fn() } }))

it('names an incomplete key under the field and clears the error on change', async () => {
  const onSubmit = vi.fn()
  const user = userEvent.setup()
  render(<EnterRecoveryKeyStep initialWords={[]} errorMessage={null} onSubmit={onSubmit} />)
  const field = screen.getByRole('textbox')

  await user.type(field, 'alpha bravo')
  await user.click(screen.getByRole('button', { name: /next/i }))
  expect(onSubmit).not.toHaveBeenCalled()
  expect(field).toHaveAccessibleDescription('Recovery key must contain exactly 24 words.')

  await user.type(field, ' charlie')
  expect(field).toHaveAttribute('aria-invalid', 'false')
})

it('names a key rejected by the recovery under the field until it changes', async () => {
  const user = userEvent.setup()
  render(<EnterRecoveryKeyStep initialWords={[]} errorMessage="Recovery key is invalid." onSubmit={vi.fn()} />)
  expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Recovery key is invalid.')
  await user.type(screen.getByRole('textbox'), 'alpha')
  expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'false')
})
