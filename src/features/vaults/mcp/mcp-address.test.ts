import { describe, expect, it } from 'vitest'
import { maskedMcpAddress } from './mcp-address'

describe('maskedMcpAddress', () => {
  it.each([
    ['https://mcp.example.com/t/4821/mcp', 'https://mcp.example.com/t/4821/mcp'],
    ['https://mcp.example.com:8443/mcp?region=eu&token=a=b', 'https://mcp.example.com:8443/mcp?region=…&token=…'],
    ['https://mcp.example.com/mcp?bare-secret', 'https://mcp.example.com/mcp?…'],
    ['https://user:secret@mcp.example.com/mcp#secret', 'https://mcp.example.com/mcp'],
  ])('shows %s as %s', (url, shown) => expect(maskedMcpAddress(url)).toBe(shown))
})
