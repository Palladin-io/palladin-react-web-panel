import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { IconSelect } from './icon-select'

const options = [
  { value: 'personal', label: 'Personal', icon: <span data-testid="icon-personal" /> },
  { value: 'team', label: 'Team', icon: <span data-testid="icon-team" /> },
  { value: 'agent-tests', label: 'Agent Tests', icon: <span data-testid="icon-agent-tests" /> },
]

function renderSelect(onChange = vi.fn(), parentKeyDown = vi.fn()) {
  render(
    <div onKeyDown={parentKeyDown}>
      <IconSelect id="vault" label="Vault" value="team" options={options} onChange={onChange}
        searchPlaceholder="Search vaults" emptyText="No matching vaults" />
    </div>,
  )
  return { onChange, parentKeyDown }
}

describe('IconSelect', () => {
  it('shows the selected option with its icon and lists every option with icons', () => {
    renderSelect()
    const picker = screen.getByRole('combobox', { name: 'Vault' })
    expect(picker).toHaveTextContent('Team')
    expect(picker).toContainElement(screen.getByTestId('icon-team'))
    fireEvent.click(picker)
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Personal', 'Team', 'Agent Tests'])
    expect(screen.getByRole('option', { name: 'Team' })).toHaveAttribute('aria-selected', 'true')
  })

  it('filters by label and chooses the active match with the keyboard', () => {
    const { onChange } = renderSelect()
    fireEvent.click(screen.getByRole('combobox', { name: 'Vault' }))
    const search = screen.getByPlaceholderText('Search vaults')
    fireEvent.change(search, { target: { value: 'agent' } })
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Agent Tests'])
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('agent-tests')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('tells when nothing matches', () => {
    renderSelect()
    fireEvent.click(screen.getByRole('combobox', { name: 'Vault' }))
    fireEvent.change(screen.getByPlaceholderText('Search vaults'), { target: { value: 'missing' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No matching vaults')).toBeInTheDocument()
  })

  it('closes only the list on Escape so the surrounding dialog stays open', () => {
    const { parentKeyDown, onChange } = renderSelect()
    fireEvent.click(screen.getByRole('combobox', { name: 'Vault' }))
    fireEvent.keyDown(screen.getByPlaceholderText('Search vaults'), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(parentKeyDown).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('chooses an option with the mouse', () => {
    const { onChange } = renderSelect()
    fireEvent.click(screen.getByRole('combobox', { name: 'Vault' }))
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Personal' }))
    expect(onChange).toHaveBeenCalledWith('personal')
  })
})
