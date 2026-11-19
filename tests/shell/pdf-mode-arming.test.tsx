import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { makeJpeg, makePdf, makeTempDir } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const ESC = String.fromCharCode(27)
const ENTER = String.fromCharCode(13)
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))

const prefsFor = (dir: string) => ({
  ...DEFAULT_PREFERENCES,
  theme: 'dark' as const,
  defaultOutput: dir,
})

/** Arms `/pdf` mode, with nothing staged yet — mirrors `toCompress` in compress-flow.test.tsx. */
async function armPdfMode(dir: string) {
  const app = render(<App initialWidth={100} prefs={prefsFor(dir)} />)
  app.stdin.write('/pdf')
  await settle()
  app.stdin.write(ENTER)
  await settle(200)
  return app
}

describe('/pdf mode arming', () => {
  it('a PDF dropped while armed opens the hub directly, no second /pdf needed', async () => {
    const dir = await makeTempDir()
    const file = await makePdf(dir, 'doc.pdf')
    const app = await armPdfMode(dir)
    app.stdin.write(file)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    const frame = app.lastFrame() ?? ''
    // The hub's own operation list, not the convert target picker.
    expect(frame).toContain('Merge')
    expect(frame).toContain('Split')
    expect(frame).toContain('needs 2+ files')
  })

  it('a non-PDF dropped while armed falls back to convert, with a reason', async () => {
    const dir = await makeTempDir()
    const file = await makeJpeg(dir, 'photo.jpg')
    const app = await armPdfMode(dir)
    app.stdin.write(file)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    const frame = unpaint(app.lastFrame() ?? '')
    expect(frame.toLowerCase()).toContain('not a pdf')
    expect(frame).toMatch(/^ {3}convert ╱/m)
    expect(frame).toContain('Convert to')
  })

  it('escaping the hub keeps the file staged, so a second PDF can join it for merge', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf')
    const b = await makePdf(dir, 'b.pdf')
    const app = await armPdfMode(dir)
    app.stdin.write(a)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    expect(app.lastFrame() ?? '').toContain('needs 2+ files')

    app.stdin.write(ESC)
    await settle()
    // Back on home, still armed — ↵'s word is the mode's — and a.pdf was
    // not dropped from the stage.
    const home = app.lastFrame() ?? ''
    expect(home).toContain('a.pdf')
    expect(home).toMatch(/↵ +pdf/)

    app.stdin.write(b)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    const frame = app.lastFrame() ?? ''
    // Two PDFs staged in pdf mode: ↵ opens the hub on both, as /pdf would.
    expect(frame).toContain('Choose an operation')
    expect(frame).toContain('a.pdf')
    expect(frame).toContain('b.pdf')
  })

  it('removing files from the merge list takes them off the card too (B5)', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf')
    const b = await makePdf(dir, 'b.pdf')
    const app = await armPdfMode(dir)
    app.stdin.write(a)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    app.stdin.write(ESC)
    await settle()
    app.stdin.write(b)
    await settle()
    app.stdin.write(ENTER)
    await settle(400)
    app.stdin.write(ENTER) // Merge
    await settle(300)
    expect(app.lastFrame() ?? '').toContain('Order the files')
    app.stdin.write('x') // a.pdf goes: one file left
    await settle(300)
    const frame = unpaint(app.lastFrame() ?? '')
    expect(frame).toContain('Choose an operation')
    expect(frame).toContain('Merge needs at least two files.')
    expect(frame).not.toContain('left')
    // The card says what is left: b.pdf, and no a.pdf.
    expect(frame).toContain('b.pdf')
    expect(frame).not.toContain('a.pdf')
  })
})
