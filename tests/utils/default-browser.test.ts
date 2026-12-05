import { describe, expect, it } from 'vitest'
import { linuxDefault, macDefault, windowsDefault } from '../../src/utils/default-browser.js'

describe('macDefault', () => {
  const handlers = (id: string, scheme = 'https') =>
    JSON.stringify({
      LSHandlers: [
        { LSHandlerContentType: 'public.html', LSHandlerRoleAll: 'com.apple.safari' },
        { LSHandlerURLScheme: scheme, LSHandlerRoleAll: id },
      ],
    })

  it.each([
    ['com.google.chrome', 'chrome'],
    ['com.apple.Safari', 'safari'],
    ['org.mozilla.firefox', 'firefox'],
    ['com.brave.Browser', 'brave'],
    ['com.microsoft.edgemac', 'edge'],
  ])('reads %s as %s', (id, browser) => {
    expect(macDefault(handlers(id))).toBe(browser)
  })

  it('falls back to the http handler', () => {
    expect(macDefault(handlers('com.google.chrome', 'http'))).toBe('chrome')
  })

  it('knows no browser yt-dlp cannot read, nor a broken file', () => {
    expect(macDefault(handlers('company.thebrowser.browser'))).toBeUndefined()
    expect(macDefault('not json')).toBeUndefined()
    expect(macDefault('{}')).toBe('safari')
  })

  it('is Safari on a Mac whose default was never changed: no https handler at all', () => {
    expect(
      macDefault(JSON.stringify({ LSHandlers: [{ LSHandlerContentType: 'public.html' }] })),
    ).toBe('safari')
  })
})

describe('windowsDefault', () => {
  it.each([
    ['ChromeHTML', 'chrome'],
    ['MSEdgeHTM', 'edge'],
    ['FirefoxURL-308046B0AF4A39CB', 'firefox'],
    ['BraveHTML', 'brave'],
  ])('reads %s as %s', (progId, browser) => {
    expect(windowsDefault(`\r\n    ProgId    REG_SZ    ${progId}\r\n`)).toBe(browser)
  })

  it('knows nothing it cannot read', () => {
    expect(windowsDefault('ERROR: The system was unable to find the specified')).toBeUndefined()
  })
})

describe('linuxDefault', () => {
  it.each([
    ['google-chrome.desktop\n', 'chrome'],
    ['firefox.desktop', 'firefox'],
    ['chromium-browser.desktop', 'chromium'],
    ['brave-browser.desktop', 'brave'],
  ])('reads %s as %s', (desktop, browser) => {
    expect(linuxDefault(desktop)).toBe(browser)
  })

  it('knows nothing else', () => {
    expect(linuxDefault('org.gnome.Epiphany.desktop')).toBeUndefined()
  })
})
