import { describe, expect, it } from 'vitest'
import { urlCredentialHost } from './credential-host'

function formerHost(url: string): string | null {
  try { return new URL(url).hostname.toLowerCase() } catch { return null }
}

const SAME = [
  'https://example.com/login', 'https://Example.COM', 'http://example.com:8080/path?q=1#x', 'https://sub.example.co.uk',
  'https://user:pass@example.com/', 'https://example.com./', 'https://xn--bcher-kva.de', 'https://bücher.de',
  'https://ЕXAMPLE.com', 'https://127.0.0.1/', 'https://0x7f.1/', 'https://2130706433/', 'https://[::1]:443/',
  'https://[2001:DB8::1]/', '  https://example.com  ', 'https://exa\tmple.com', 'not a url', 'example.com',
  '', 'https://', 'https://例え.テスト/',
]

describe('urlCredentialHost', () => {
  it.each(SAME)('equals the former host for %j', (url) => {
    expect(urlCredentialHost(url)).toBe(formerHost(url))
  })

  // Narrower than before: only http(s) URLs carry a credential host.
  it.each([
    ['mailto:user@example.com', ''],
    ['javascript:alert(1)', ''],
    ['file:///etc/passwd', ''],
    ['about:blank', ''],
    ['ftp://Example.com/', 'example.com'],
    ['foo://Example.COM/x', 'example.com'],
  ])('stores no host for %j where the former code stored %j', (url, former) => {
    expect(formerHost(url)).toBe(former)
    expect(urlCredentialHost(url)).toBeNull()
  })
})
