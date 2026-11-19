import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const ESC = String.fromCharCode(27)
const ENTER = String.fromCharCode(13)
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const plain = (f: string | undefined) => unpaint((f ?? '').replace(SGR, ''))

async function waitFor(ok: () => boolean, ms = 8000) {
  const start = Date.now()
  while (!ok() && Date.now() - start < ms) await settle(40)
}

/** A folder Forge finds nothing to convert in: dropping it is refused with a panel. */
async function unsupported(root: string, name: string) {
  const dir = join(root, name)
  await mkdir(dir)
  await writeFile(join(dir, 'notes.txt'), 'plain text, not a picture\n')
  return dir
}

const lines = (f: string) => f.split('\n')
const RULE = /^ +─{20,}$/

function app(width: number, height: number, dir: string) {
  return render(
    <App
      initialWidth={width}
      initialHeight={height}
      prefs={{ ...DEFAULT_PREFERENCES, theme: 'dark', defaultOutput: dir }}
    />,
  )
}

// The band gives way before the drop surface on a short screen (`homeLayout`'s
// order); the rule and the key row never do.
describe('error panels on home keep the rule and the window (QA 06 #3)', () => {
  it('one panel at 80×24', async () => {
    const root = await makeTempDir()
    const a = app(80, 24, root)
    await settle()
    a.stdin.write(await unsupported(root, 'only-unsupported'))
    await settle()
    a.stdin.write(ENTER)
    await waitFor(() => plain(a.lastFrame()).includes('No images found'))
    await settle()
    const f = plain(a.lastFrame())
    expect(f).toContain('No images found')
    expect(lines(f).some((l) => RULE.test(l))).toBe(true)
    expect(lines(f)).toHaveLength(23)
  }, 20_000)

  it('two panels at 100×32', async () => {
    const root = await makeTempDir()
    const a = app(100, 32, root)
    await settle()
    a.stdin.write(await unsupported(root, 'first'))
    await settle()
    a.stdin.write(ENTER)
    await waitFor(() => plain(a.lastFrame()).includes('No images found'))
    await settle()
    a.stdin.write(await unsupported(root, 'second'))
    await settle()
    a.stdin.write(ENTER)
    await waitFor(() => plain(a.lastFrame()).includes('second contains'))
    await settle()
    const f = plain(a.lastFrame())
    expect(lines(f).some((l) => RULE.test(l))).toBe(true)
    expect(lines(f)).toHaveLength(31)
    // The newest panel, whole; the one before waits for the scrollback.
    expect(f).toContain('second contains')
  }, 20_000)

  it('esc on an empty field lets the panels go', async () => {
    const root = await makeTempDir()
    const a = app(80, 24, root)
    await settle()
    a.stdin.write(await unsupported(root, 'only-unsupported'))
    await settle()
    a.stdin.write(ENTER)
    await waitFor(() => plain(a.lastFrame()).includes('No images found'))
    await settle()
    a.stdin.write(ESC)
    await settle(400)
    // The live screen, not the scrollback block the panel went to.
    const f = plain(a.lastFrame())
    const live = f.slice(f.lastIndexOf('1 convert'))
    expect(live).toContain('Drop a file here')
    expect(live).not.toContain('No images found')
  }, 20_000)
})
