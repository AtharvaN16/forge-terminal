import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { formatBytes } from '../../src/core/units.js'
import { encodeToBuffer } from '../../src/engines/image.js'
import { probe } from '../../src/engines/registry.js'
import { App } from '../../src/shell/App.js'
import { makeGradientPng, makeTempDir } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const ESC = String.fromCharCode(27)
const ENTER = '\r'
const LEFT = `${ESC}[D`
const RIGHT = `${ESC}[C`
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const plain = (f: string | undefined) => unpaint((f ?? '').replace(SGR, ''))
const lines = (f: string | undefined) => plain(f).split('\n')
const keyRow = (f: string | undefined) => lines(f).findLast((l) => l.trim() !== '') ?? ''
/** The size line of an already plain frame (plain twice would strip the margin again). */
const sizeLine = (frame: string) =>
  frame
    .split('\n')
    .find(
      (l) =>
        /^ {2}(?! ).*(smaller|larger|about the same|measuring)/.test(l) && !l.includes('sharper'),
    ) ?? ''

async function waitFor(lastFrame: () => string | undefined, ok: (f: string) => boolean) {
  const start = Date.now()
  while (!ok(plain(lastFrame())) && Date.now() - start < 10_000) await settle(30)
  return plain(lastFrame())
}

const prefsFor = (dir: string, quality?: number) => ({
  ...DEFAULT_PREFERENCES,
  theme: 'dark' as const,
  defaultOutput: dir,
  ...(quality === undefined ? {} : { quality }),
})

/**
 * A PNG at Quality, converting to JPEG (the first lossy target). With no
 * quality of the user's own, the slider opens on JPEG's default, 82 (B2).
 */
async function atQuality(quality?: number) {
  const dir = await makeTempDir()
  const file = await makeGradientPng(dir, 'test.png', 200)
  const app = render(<App initialWidth={80} initialHeight={24} prefs={prefsFor(dir, quality)} />)
  await settle()
  app.stdin.write(file)
  await settle()
  app.stdin.write(ENTER)
  await settle(400)
  app.stdin.write(ENTER) // JPEG, the first target for a PNG
  await settle(300)
  return { app, file }
}

/** What JPEG at `quality` really comes to, encoded the same way. */
async function realSize(file: string, quality: number) {
  const source = await probe(file)
  const bytes = await encodeToBuffer(source, 'jpeg', {
    background: '#ffffff',
    keepMetadata: false,
    quality,
  })
  return formatBytes(bytes.length)
}

describe('Quality', () => {
  it('titles the question and says what it is for, then the slider at JPEG’s own default', async () => {
    const { app } = await atQuality()
    const frame = plain(app.lastFrame())
    expect(frame).toMatch(/^ {2}Quality {40,}JPEG$/m)
    expect(frame).toMatch(/^ +82$/m)
    expect(frame).toMatch(/^ {2}smaller {34}sharper$/m)
  })

  it('opens on the quality the user set, where they set one (B2)', async () => {
    const { app } = await atQuality(60)
    expect(plain(app.lastFrame())).toMatch(/^ +60$/m)
  })

  it('shows the measured size of the value it rests on, as an encode really made it', async () => {
    const { app, file } = await atQuality()
    const frame = await waitFor(app.lastFrame, (f) =>
      /smaller|larger|about the same/.test(sizeLine(f)),
    )
    const expected = await realSize(file, 82)
    expect(sizeLine(frame)).toMatch(
      new RegExp(`^ {2}${expected.replace('.', '\\.')}  (\\d+% (smaller|larger)|about the same)`),
    )
  })

  it('says measuring… while the new value is encoded, then its own size', async () => {
    const { app, file } = await atQuality()
    await waitFor(app.lastFrame, (f) => /smaller|larger|about the same/.test(sizeLine(f)))
    app.stdin.write(LEFT)
    await settle(60)
    expect(plain(app.lastFrame())).toMatch(/^ +77$/m)
    expect(sizeLine(plain(app.lastFrame()))).toMatch(/measuring/)
    const frame = await waitFor(app.lastFrame, (f) =>
      /smaller|larger|about the same/.test(sizeLine(f)),
    )
    expect(sizeLine(frame)).toContain(await realSize(file, 77))
  })

  it('remembers a size it has measured: back at 82 there is nothing to wait for', async () => {
    const { app, file } = await atQuality()
    await waitFor(app.lastFrame, (f) => /smaller|larger|about the same/.test(sizeLine(f)))
    app.stdin.write(LEFT)
    await waitFor(
      app.lastFrame,
      (f) => /77/.test(f) && /smaller|larger|about the same/.test(sizeLine(f)),
    )
    app.stdin.write(RIGHT)
    await settle(40)
    expect(sizeLine(plain(app.lastFrame()))).toContain(await realSize(file, 82))
  })

  it('keys: ←→ adjust and ↵ confirm, with mode, back and quit in the footnote', async () => {
    const { app } = await atQuality()
    const keys = keyRow(app.lastFrame())
    expect(keys).toMatch(/^ +←→ +adjust +↵ +confirm/)
    expect(keys).toMatch(/esc back · ctrl-c quit$/)
  })
})
