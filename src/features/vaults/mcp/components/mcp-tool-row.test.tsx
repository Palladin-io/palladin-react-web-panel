import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { McpToolRow } from './mcp-tool-row'
import type { McpToolView } from '../use-mcp-server'

const DESCRIPTION = `### Exec\n\nRuns **any** command. <img src=x onerror=alert(1)>\n${'More details. '.repeat(40)}`
const tool = (description: string): McpToolView => ({
  name: 'exec', description, access: 'unknown', serverAccess: 'unknown', classified: false, recentChange: null, shortened: false,
})

describe('an MCP tool row', () => {
  it('shows a long description as two lines of plain text that expand', async () => {
    const user = userEvent.setup()
    const { container } = render(<McpToolRow tool={tool(DESCRIPTION)} classifying={false} disabled={false} />)
    const text = screen.getByText(/Runs \*\*any\*\* command/).closest('.break-words')!
    expect(text).toHaveClass('line-clamp-2', 'whitespace-normal')
    expect(text.textContent).toContain('### Exec')
    expect(container.querySelector('img, h3, strong')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show all' }))
    expect(text).not.toHaveClass('line-clamp-2')
    expect(text).toHaveClass('whitespace-pre-wrap')
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('offers no expansion for a short description', () => {
    render(<McpToolRow tool={tool('Run a query')} classifying={false} disabled={false} />)
    expect(screen.getByText('Run a query').closest('.break-words')).not.toHaveClass('line-clamp-2')
    expect(screen.queryByRole('button', { name: 'Show all' })).not.toBeInTheDocument()
  })
})
