import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureWebsiteIconsWithin } from '../api/public-assets-api'
import { useWebsiteIcon } from './use-website-icon'

vi.mock('../api/public-assets-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/public-assets-api')>()),
  ensureWebsiteIconsWithin: vi.fn(),
}))

const asset = { id: '10000000-0000-4000-8000-000000000001', type: 'websiteIcon', name: 'Example', url: 'https://assets.example.invalid/icon.png', revision: 2, aliases: [] }

describe('useWebsiteIcon', () => {
  beforeEach(() => vi.mocked(ensureWebsiteIconsWithin).mockReset())

  it('looks up only the public hostname and returns a public-asset icon reference', async () => {
    vi.mocked(ensureWebsiteIconsWithin).mockResolvedValue(new Map([['example.invalid', asset]]))
    const { result } = renderHook(() => useWebsiteIcon('https://example.invalid/login?user=secret'))
    await waitFor(() => expect(result.current).toMatch(/^public-asset:10000000-0000-4000-8000-000000000001\|2\|/))
    expect(ensureWebsiteIconsWithin).toHaveBeenCalledWith(['example.invalid'], 5_000)
  })

  it('stays empty without a valid URL or when no icon is published', async () => {
    const { result: missing } = renderHook(() => useWebsiteIcon(undefined))
    expect(missing.current).toBeNull()
    expect(ensureWebsiteIconsWithin).not.toHaveBeenCalled()
    vi.mocked(ensureWebsiteIconsWithin).mockResolvedValue(new Map())
    const { result } = renderHook(() => useWebsiteIcon('https://unknown.invalid'))
    await waitFor(() => expect(ensureWebsiteIconsWithin).toHaveBeenCalled())
    expect(result.current).toBeNull()
  })
})
