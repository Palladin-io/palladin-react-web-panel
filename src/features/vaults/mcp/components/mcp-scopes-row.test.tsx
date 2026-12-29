import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { McpScopesRow } from './mcp-scopes-row'

const MANY = Array.from({ length: 214 }, (_, index) => `scope:${String(index).padStart(3, '0')}`)

describe('granted scopes of an MCP server', () => {
  it('lists a few scopes in full', () => {
    render(<McpScopesRow scopes={['events', 'mcp']} />)
    expect(screen.getByText('events, mcp')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows three scopes and the count of the rest, then all of them with search', async () => {
    const user = userEvent.setup()
    render(<McpScopesRow scopes={MANY} />)
    expect(screen.getByText('scope:000, scope:001, scope:002')).toBeInTheDocument()
    expect(screen.getByText(/214/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    const preview = screen.getByText('scope:000, scope:001, scope:002').closest('span.break-all')
    expect(preview?.nextElementSibling).toBe(screen.getByRole('button', { name: '+211 more' }))
    expect(preview).not.toHaveClass('block')
    await user.click(screen.getByRole('button', { name: '+211 more' }))
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(214)
    await user.type(screen.getByPlaceholderText('Search scopes'), 'scope:21')
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['scope:210', 'scope:211', 'scope:212', 'scope:213'])
    await user.type(screen.getByPlaceholderText('Search scopes'), 'x')
    expect(screen.getByText('No matching scopes')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})
