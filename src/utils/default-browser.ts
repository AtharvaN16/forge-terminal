/**
 * The browser whose sign-in a link offers to borrow (video links spec §5):
 * the user's default browser, when yt-dlp can read its sign-in; else the
 * first such browser installed; else the system's own (Safari, Edge,
 * Firefox). Read once per ask, never cached: it changes when the user
 * changes it.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SignInBrowser } from '../core/browsers.js'

const run = promisify(execFile)

/** macOS bundle ids, Windows ProgIds and Linux desktop files, to yt-dlp's names. */
const MAC: Record<string, SignInBrowser> = {
  'com.google.chrome': 'chrome',
  'com.apple.safari': 'safari',
  'org.mozilla.firefox': 'firefox',
  'com.brave.browser': 'brave',
  'com.microsoft.edgemac': 'edge',
  'org.chromium.chromium': 'chromium',
  'com.operasoftware.opera': 'opera',
  'com.vivaldi.vivaldi': 'vivaldi',
}
const MAC_APPS: Array<[string, SignInBrowser]> = [
  ['Google Chrome.app', 'chrome'],
  ['Firefox.app', 'firefox'],
  ['Brave Browser.app', 'brave'],
  ['Microsoft Edge.app', 'edge'],
]

/**
 * The https handler in LaunchServices' JSON (`plutil -convert json`), as
 * yt-dlp names it. No handler set means the Mac's own, Safari; one yt-dlp
 * cannot read (Arc) is undefined.
 */
export function macDefault(json: string): SignInBrowser | undefined {
  let handlers: unknown
  try {
    handlers = (JSON.parse(json) as { LSHandlers?: unknown }).LSHandlers
  } catch {
    return undefined
  }
  if (!Array.isArray(handlers)) return 'safari'
  for (const scheme of ['https', 'http']) {
    const h = handlers.find((x: Record<string, unknown>) => x?.LSHandlerURLScheme === scheme) as
      | Record<string, unknown>
      | undefined
    const id = h?.LSHandlerRoleAll
    if (typeof id === 'string') return MAC[id.toLowerCase()]
  }
  return 'safari'
}

/** The ProgId Windows keeps for https (`reg query … UserChoice`), as yt-dlp names it. */
export function windowsDefault(regOutput: string): SignInBrowser | undefined {
  const progId = regOutput.match(/ProgId\s+REG_SZ\s+(\S+)/i)?.[1]?.toLowerCase() ?? ''
  if (progId.startsWith('chromehtml')) return 'chrome'
  if (progId.startsWith('msedgehtm')) return 'edge'
  if (progId.startsWith('firefoxurl')) return 'firefox'
  if (progId.startsWith('bravehtml')) return 'brave'
  if (progId.startsWith('operastable')) return 'opera'
  if (progId.startsWith('vivaldihtm')) return 'vivaldi'
  return undefined
}

/** `xdg-settings get default-web-browser`'s desktop file, as yt-dlp names it. */
export function linuxDefault(desktop: string): SignInBrowser | undefined {
  const d = desktop.trim().toLowerCase()
  if (d.includes('chromium')) return 'chromium'
  if (d.includes('chrome')) return 'chrome'
  if (d.includes('firefox')) return 'firefox'
  if (d.includes('brave')) return 'brave'
  if (d.includes('edge')) return 'edge'
  if (d.includes('opera')) return 'opera'
  if (d.includes('vivaldi')) return 'vivaldi'
  return undefined
}

export async function defaultBrowser(
  platform: NodeJS.Platform = process.platform,
): Promise<SignInBrowser> {
  try {
    if (platform === 'darwin') {
      const plist = join(
        homedir(),
        'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist',
      )
      const { stdout } = await run('plutil', ['-convert', 'json', '-o', '-', plist])
      const found = macDefault(stdout)
      if (found) return found
    } else if (platform === 'win32') {
      const { stdout } = await run('reg', [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice',
        '/v',
        'ProgId',
      ])
      const found = windowsDefault(stdout)
      if (found) return found
    } else {
      const { stdout } = await run('xdg-settings', ['get', 'default-web-browser'])
      const found = linuxDefault(stdout)
      if (found) return found
    }
  } catch {}
  if (platform === 'darwin') {
    // A default yt-dlp cannot read (Arc): the first browser installed that it can.
    for (const [app, b] of MAC_APPS) {
      if (
        existsSync(join('/Applications', app)) ||
        existsSync(join(homedir(), 'Applications', app))
      )
        return b
    }
    return 'safari'
  }
  return platform === 'win32' ? 'edge' : 'firefox'
}
