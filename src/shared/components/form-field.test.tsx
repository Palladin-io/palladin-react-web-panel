import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { FormInput } from './form-field'

it('lets the user reveal and hide a password while keeping it out of analytics', async () => {
  const user = userEvent.setup()
  render(<FormInput id="pw" label="Master Password" type="password" defaultValue="secret" />)
  const input = screen.getByLabelText('Master Password')
  expect(input).toHaveAttribute('type', 'password')
  expect(input).toHaveClass('ph-no-capture')

  await user.click(screen.getByRole('button', { name: 'Show password' }))
  expect(input).toHaveAttribute('type', 'text')
  expect(input).toHaveClass('ph-no-capture')
  // A revealed master password must not reach cloud spell-check services.
  expect(input).toHaveAttribute('spellcheck', 'false')
  expect(input).toHaveAttribute('autocorrect', 'off')
  expect(input).toHaveAttribute('autocapitalize', 'off')

  await user.click(screen.getByRole('button', { name: 'Hide password' }))
  expect(input).toHaveAttribute('type', 'password')
})

it('adds no reveal control to ordinary text fields', () => {
  render(<FormInput id="email" label="Email" type="email" />)
  expect(screen.queryByRole('button', { name: 'Show password' })).not.toBeInTheDocument()
})
