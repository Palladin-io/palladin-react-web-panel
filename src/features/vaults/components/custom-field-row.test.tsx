import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CustomFieldRow } from './custom-field-row'

it('shows a one-time code, never the seed, when the issuer and account are null', async () => {
  const value = { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1' as const, digits: 6, period: 30, issuer: null, account: null }
  render(<CustomFieldRow field={{ id: 'totp', label: 'Code', type: 'totp', value }} />)
  expect(await screen.findByText(/^\d{3} \d{3}$/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Reveal' })).not.toBeInTheDocument()
})

it('keeps the line breaks of a text field', () => {
  render(<CustomFieldRow field={{ id: 'text', label: 'Text', type: 'text', value: 'first\nsecond' }} />)
  expect(screen.getByText(/first/)).toHaveClass('whitespace-pre-wrap')
})
