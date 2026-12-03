import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { evaluatePasswordStrength } from '../lib/password-strength'
import { PasswordStrengthZone } from './password-strength-zone'

function renderZone(password: string, attempted = false) {
  const { score } = evaluatePasswordStrength(password)
  return render(<PasswordStrengthZone password={password} score={score} attempted={attempted} />)
}

describe('PasswordStrengthZone', () => {
  it('stays hidden until the user types or tries to submit', () => {
    const { container } = renderZone('')
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the minimum length requirement after an empty submit', () => {
    renderZone('', true)
    expect(screen.getByText('Too short')).toBeInTheDocument()
    expect(screen.getByText(/at least 8 characters/i)).toBeInTheDocument()
  })

  it.each([
    ['abcdefgh', 'Weak', 'var(--cv-primary)', /12\+ characters/i],
    ['abcdefghijkl', 'Fair', 'var(--cv-premium)', /mix of letters, digits and symbols/i],
  ])('colours %s as %s and lists what is missing', (password, label, tone, missing) => {
    renderZone(password)
    const zone = screen.getByText(label).closest('section')
    expect(zone?.getAttribute('style')).toContain(tone)
    expect(screen.getByText(missing)).toBeInTheDocument()
  })

  it('turns success green with nothing left to add for a strong password', () => {
    renderZone('Correct-horse-91!')
    const zone = screen.getByText('Very strong').closest('section')
    expect(zone?.getAttribute('style')).toContain('var(--cv-success)')
    expect(zone?.querySelector('p')).toBeNull()
  })
})
