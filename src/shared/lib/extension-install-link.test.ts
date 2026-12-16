import { describe, expect, it } from 'vitest'
import { extensionInstallLink } from './extension-install-link'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const CHROME = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'

describe('extension install link', () => {
  it.each([
    [CHROME, ID, '', `https://chromewebstore.google.com/detail/${ID}`],
    ['Mozilla/5.0 (Macintosh) Gecko/20100101 Firefox/140.0', ID, 'ext@example.com', 'https://addons.mozilla.org/firefox/addon/ext%40example.com/'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1 (KHTML, like Gecko) Version/19.0 Safari/605.1', ID, 'ext@example.com', null],
    [CHROME, '', '', null], [CHROME, 'javascript:alert(1)', '', null],
  ])('%s', (userAgent, chromium, firefox, link) => {
    expect(extensionInstallLink(userAgent, chromium, firefox)).toBe(link)
  })
})
