import { describe, expect, it } from 'vitest'
import { externalWebUrl } from './entry-presentation'

describe('externalWebUrl', () => {
  it.each([
    ['https://example.com/login', 'https://example.com/login'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['example.com/login', 'https://example.com/login'],
    ['example.com:8443', 'https://example.com:8443'],
  ])('opens the web address %s', (url, target) => expect(externalWebUrl(url)).toBe(target))

  it.each(['ssh://build.example.com', 'mailto:anna@example.com', 'javascript:alert(1)//a.b', 'postgres:pw@db.example.com', 'android://hash@com.example.app/', 'build-host', ''])(
    'never opens %s', (url) => expect(externalWebUrl(url)).toBeNull())
})
