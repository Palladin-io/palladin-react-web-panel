import { describe, expect, it } from 'vitest'
import { mcpMemberSecret } from '../../test/mcp-fixture'
import { editMcpServerSecret, mcpServerConnection } from './mcp-create'

const NEXT_KEY = '5a000000-0000-4000-8000-0000000000aa'

describe('editing the MemberSecret of an MCP server', () => {
  it('changes the presentation and nothing of the connection', () => {
    const previous = mcpMemberSecret()
    const next = editMcpServerSecret(previous, { label: ' Reports ', description: ' ', icon: { reference: 'builtin:bolt', color: '#123456' } })
    expect(next).toMatchObject({ memberLabel: 'Reports', description: null, icon: { kind: 'glyph', value: 'bolt' }, color: '#123456' })
    expect(next.content).toEqual(previous.content)
  })

  it('keeps the icon unless a new one is given', () => {
    const previous = mcpMemberSecret()
    const next = editMcpServerSecret(previous, { label: 'Reports', description: '' })
    expect([next.icon, next.color]).toEqual([previous.icon, previous.color])
  })

  it('moves a server with an API key to another address with its state, catalog and policy keys', () => {
    const previous = mcpMemberSecret('header')
    const { headerName } = mcpServerConnection(previous)
    const next = editMcpServerSecret(previous, { label: 'Reports', description: '', header: { url: 'https://new.example.com/mcp', headerName: headerName!, keyEntryId: NEXT_KEY } })
    expect(mcpServerConnection(next)).toEqual({ url: 'https://new.example.com/mcp', host: 'new.example.com', authKind: 'header', headerName, keyEntryId: NEXT_KEY })
    expect(next.content).toMatchObject({ stateKey: previous.content.stateKey, catalogKey: previous.content.catalogKey, policyKey: previous.content.policyKey })
  })

  it('never moves a signed-in server, and refuses an address the contract does not allow', () => {
    const header = { url: 'https://new.example.com/mcp', headerName: 'X-Api-Key', keyEntryId: NEXT_KEY }
    expect(() => editMcpServerSecret(mcpMemberSecret('oauth'), { label: 'A', description: '', header })).toThrow('new sign-in')
    expect(() => editMcpServerSecret(mcpMemberSecret('header'), { label: 'A', description: '', header: { ...header, url: 'http://new.example.com' } })).toThrow('not allowed')
  })
})
