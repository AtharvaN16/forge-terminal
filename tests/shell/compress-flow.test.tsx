import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { MODE_KINDS } from '../../src/shell/home-art.js'
import { SYMBOLS } from '../../src/shell/theme.js'
import { makeGradientPng, makeJpeg, makeTempDir, makeTiff } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const ENTER = String.fromCharCode(13)
const DOWN = `${String.fromCharCode(27)}[B`
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))

/**
 * Enters the compress flow, then drops a file into it.
 *
 * `/compress` is typed at the prompt, which is where the palette lives —
 * once a file is staged the shell is showing a picker, not a prompt.
 */
async function toCompress(name = 'photo.jpg') {
  const dir = await makeTempDir()
  // A smooth picture saved at 95: compressing it really does make it
  // smaller, and WebP does better again.
  const file = join(dir, name)
  await sharp(await makeGradientPng(dir, 'smooth.png', 128))
    .jpeg({ quality: 95 })
    .toFile(file)
  // A quality of the user's own, 80: at JPEG's default (82) this small
  // gradient's WebP is just under the quarter the suggestion needs.
  const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir, quality: 80 }
  const app = render(<App initialWidth={100} prefs={prefs} />)
  app.stdin.write('/compress')
  await settle()
  app.stdin.write(ENTER)
  await settle(200)
  app.stdin.write(file)
  await settle()
  app.stdin.write(ENTER)
  await settle(500)
  return { ...app, dir }
}

/** Walks the remaining step: Save as, with the proposed name in the default folder. */
async function finish(stdin: { write: (s: string) => void }) {
  stdin.write(ENTER)
  await settle(1200)
}

describe('compress in the shell', () => {
  it('asks how to compress', async () => {
    const { lastFrame } = await toCompress()
    const frame = lastFrame() ?? ''
    expect(frame).toContain('By quality')
    expect(frame).toContain('To a target size')
  })

  it('esc on the quality slider steps back to the method picker', async () => {
    const { stdin, lastFrame } = await toCompress()
    stdin.write(ENTER) // By quality
    await settle(300)
    stdin.write(String.fromCharCode(27))
    await settle(300)
    // Compress has no format picker to go back to: a blank screen here has
    // nothing mounted to answer a key, so the app looks frozen.
    expect(lastFrame() ?? '').toContain('By quality')
    expect(lastFrame() ?? '').toContain('To a target size')
  })

  it('esc on Save as after a target size steps back to the size field', async () => {
    const { stdin, lastFrame } = await toCompress()
    stdin.write(DOWN) // To a target size
    stdin.write(ENTER)
    await settle(300)
    stdin.write('20kb')
    await settle(100)
    stdin.write(ENTER)
    await settle(1500)
    expect(lastFrame() ?? '').toContain('Save as')
    stdin.write(String.fromCharCode(27))
    await settle(400)
    // Not "Format": compress has no format picker, and landing there left
    // nothing mounted to answer a key.
    expect(lastFrame() ?? '').toContain('Target size')
    expect(lastFrame() ?? '').not.toContain('Format')
  })

  it('compresses by quality and writes a suffixed file', async () => {
    const { stdin, dir } = await toCompress()
    stdin.write(ENTER) // By quality
    await settle()
    stdin.write(ENTER) // accept the slider
    await settle()
    await finish(stdin)

    const written = (await readdir(dir)).filter((f) => f.includes('-small'))
    expect(written).toHaveLength(1)
    expect(written[0]).toContain('-small')
    expect(written[0]?.endsWith('.jpg')).toBe(true)
  }, 20_000)

  it('keeps the format — a compressed jpeg is still a jpeg', async () => {
    const { stdin, dir } = await toCompress()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)

    const written = (await readdir(dir)).find((f) => f.includes('-small'))
    const meta = await sharp(join(dir, written ?? '')).metadata()
    expect(meta.format).toBe('jpeg')
  }, 20_000)

  it('takes a target size and lands under it', async () => {
    const { stdin, dir } = await toCompress()
    stdin.write(DOWN) // To a target size
    await settle()
    stdin.write(ENTER)
    await settle()
    stdin.write('2kb')
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)

    const written = (await readdir(dir)).find((f) => f.includes('-small'))
    expect(written).toBeDefined()
    const { size } = await stat(join(dir, written ?? ''))
    expect(size).toBeLessThanOrEqual(2048)
  }, 30_000)

  it('rejects a size it cannot parse, in the field, until the field changes', async () => {
    const { stdin, lastFrame } = await toCompress()
    stdin.write(DOWN)
    await settle()
    stdin.write(ENTER)
    await settle()
    stdin.write('banana')
    await settle()
    stdin.write(ENTER)
    await settle(300)
    const frame = lastFrame() ?? ''
    // Still on the size step, and told why: the refusal as one tinted row.
    expect(frame).toContain('Target size')
    expect(frame).toMatch(/Not a size {3}banana is not a size\. Try 500kb or 2mb\./)

    // Typing again clears it: the row never contradicts the live hint above.
    stdin.write('5')
    await settle()
    expect(lastFrame() ?? '').not.toContain('Not a size')
  }, 20_000)

  it('/compress on a lossless source says why it cannot', async () => {
    const dir = await makeTempDir()
    const tiff = await makeTiff(dir, 'flat.tiff')
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir }
    const { stdin, lastFrame, frames } = render(<App initialWidth={100} prefs={prefs} />)
    stdin.write('/compress')
    await settle()
    stdin.write(ENTER)
    await settle(200)
    stdin.write(tiff)
    await settle()
    stdin.write(ENTER)
    await settle(500)
    const all = frames.join('') + (lastFrame() ?? '')
    expect(all).toContain('Nothing to compress')
    expect(all.toLowerCase()).toContain('lossless')
  }, 20_000)

  it('lets the lossless refusal go with the file it was about', async () => {
    const dir = await makeTempDir()
    const tiff = await makeTiff(dir, 'flat.tiff')
    const jpg = await makeJpeg(dir, 'photo.jpg')
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir }
    const { stdin, lastFrame } = render(<App initialWidth={100} prefs={prefs} />)
    stdin.write('/compress')
    await settle()
    stdin.write(ENTER)
    await settle(200)
    stdin.write(tiff)
    await settle()
    stdin.write(ENTER)
    await settle(500)
    // Refused into convert's picker, still holding the TIFF: the reason stays.
    expect(lastFrame() ?? '').toContain('Nothing to compress')

    stdin.write(String.fromCharCode(27)) // esc: the TIFF off the bench
    await settle(300)
    stdin.write('/compress')
    await settle()
    stdin.write(ENTER)
    await settle(200)
    stdin.write(jpg)
    await settle()
    stdin.write(ENTER)
    await settle(500)
    const frame = lastFrame() ?? ''
    expect(frame).toContain('By quality')
    expect(frame).not.toContain('Nothing to compress')
  }, 20_000)

  it('leaves the convert flow untouched', async () => {
    // Dropping a file still means convert — the fastest path stays fastest.
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'photo.jpg')
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir }
    const { stdin, lastFrame } = render(<App initialWidth={100} prefs={prefs} />)
    stdin.write(jpg)
    await settle()
    stdin.write(ENTER)
    await settle(400)
    expect(lastFrame() ?? '').toContain('Convert to')
  }, 20_000)
})

describe('the format suggestion', () => {
  it('offers a stronger format after compressing, with a measured size', async () => {
    const { stdin, lastFrame, frames } = await toCompress()
    stdin.write(ENTER) // By quality
    await settle()
    stdin.write(ENTER) // accept the slider
    await settle()
    await finish(stdin)
    await settle(600)

    const all = frames.join('') + (lastFrame() ?? '')
    // WebP is the candidate for a JPEG. The number beside it came from an
    // actual encode, not an estimate.
    expect(all).toContain('WebP would be')
    expect(all).toMatch(/\d+% smaller again/)
  }, 30_000)

  /**
   * The sentence is an offer, not a problem: the file the user asked for is
   * already written and correct. Drawn with the warning glyph it read as
   * something having gone wrong — `\u26a0` is what this shell puts in front of a
   * skipped file, a bad size and a refused command, and it should keep
   * meaning only that.
   */
  it('reads as an offer rather than a warning', async () => {
    const { stdin, lastFrame, frames } = await toCompress()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)
    await settle(600)

    const all = frames.join('') + (lastFrame() ?? '')
    expect(all).toContain(`${SYMBOLS.tip} WebP would be`)
    expect(all).not.toContain(`${SYMBOLS.warn} WebP would be`)
  }, 30_000)

  it('offers a key to act on it', async () => {
    const { stdin, lastFrame } = await toCompress()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)
    await settle(600)
    // On Done's key row, after ←→ choose and ↵ confirm: `c` and the format it converts to.
    expect(lastFrame() ?? '').toMatch(/↵ {2}confirm {3}c {2}WebP/)
  }, 30_000)

  it('takes it with c, to Save as, the name proposed for the new format', async () => {
    const { stdin, lastFrame } = await toCompress()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)
    await settle(600)
    stdin.write('c')
    await settle(400)
    const frame = lastFrame() ?? ''
    expect(frame).toContain('Save as')
    // Convert's proposal, not compress's: no "-small", and the new extension.
    expect(frame.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')).toMatch(
      /name +photo +\.webp/,
    )
  }, 30_000)

  it('c makes the file the offer measured, and Done says the conversion (QA 03 #3)', async () => {
    const { stdin, lastFrame, dir } = await toCompress()
    stdin.write(ENTER) // By quality
    await settle()
    stdin.write(`${String.fromCharCode(27)}[D`.repeat(10)) // well below the default
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)
    await settle(600)
    const offer = unpaint(lastFrame() ?? '').match(/WebP would be ([\d.]+) (B|KB)/)
    expect(offer).not.toBeNull()
    stdin.write('c')
    await settle(400)
    await finish(stdin)
    await settle(600)
    const bytes = (await stat(join(dir, 'photo.webp'))).size
    const [, n, unit] = offer as RegExpMatchArray
    const promised = Number(n) * (unit === 'KB' ? 1000 : 1)
    expect(Math.abs(bytes - promised)).toBeLessThan(Math.max(100, promised * 0.05))
    const frame = unpaint(lastFrame() ?? '')
    expect(frame).toMatch(/JPEG ─▸ WebP/)
    expect(frame).not.toMatch(/─▸ quality/)
  }, 30_000)

  it('says nothing after an ordinary conversion', async () => {
    // The suggestion belongs to compression: after /convert the user has
    // already chosen a format, and second-guessing it is noise.
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'photo.jpg')
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir }
    const { stdin, lastFrame, frames } = render(<App initialWidth={100} prefs={prefs} />)
    stdin.write(jpg)
    await settle()
    stdin.write(ENTER)
    await settle(400)
    stdin.write(DOWN) // webp
    await settle()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER) // quality
    await settle()
    await finish(stdin)
    await settle(600)

    const all = frames.join('') + (lastFrame() ?? '')
    expect(all).not.toContain('would be')
  }, 30_000)
})

describe('knowing which mode you are in', () => {
  it('names the mode once compress is active', async () => {
    const { lastFrame } = await toCompress()
    const frame = unpaint(lastFrame() ?? '')
    // Once a file is on screen the header bar names the mode: its chip.
    expect(frame).toMatch(/^ {3}compress ╱/m)
  })

  it('names convert too — a mode you cannot see is one you can be in by accident', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'photo.jpg')
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir }
    const { stdin, lastFrame } = render(<App initialWidth={100} prefs={prefs} />)
    stdin.write(jpg)
    await settle()
    stdin.write(ENTER)
    await settle(400)
    const frame = unpaint(lastFrame() ?? '')
    expect(frame).toMatch(/^ {3}convert ╱/m)
    expect(frame).not.toContain('compress')
  }, 20_000)

  it('names the mode before any file is dropped', () => {
    // The home screen says it with the drop zone's kinds line, which is the
    // mode's own.
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const }
    expect(render(<App initialWidth={100} prefs={prefs} />).lastFrame() ?? '').toContain(
      MODE_KINDS.convert,
    )
  })

  it('goes Home from compress too, the same word in every mode', async () => {
    const { stdin, lastFrame, frames } = await toCompress()
    stdin.write(ENTER)
    await settle()
    stdin.write(ENTER)
    await settle()
    await finish(stdin)
    await settle(600)
    const all = frames.join('') + (lastFrame() ?? '')
    expect(all).toContain('↵ Home')
    expect(all).not.toContain('convert another')
  }, 30_000)

  it('/convert switches back out of compress', async () => {
    const { stdin, lastFrame } = await toCompress()
    // esc off the mode step, back to the prompt, then switch.
    stdin.write(String.fromCharCode(27))
    await settle(200)
    stdin.write('/convert')
    await settle()
    stdin.write(ENTER)
    await settle(300)
    const frame = lastFrame() ?? ''
    expect(frame).not.toContain(MODE_KINDS.compress)
    expect(frame).toContain(MODE_KINDS.convert)
  }, 20_000)
})

describe('the commands are discoverable', () => {
  it('home shows "/ menu" above the key row', () => {
    const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const }
    const frame = render(<App initialWidth={100} prefs={prefs} />).lastFrame() ?? ''
    expect(frame).toMatch(/\/\s+menu/)
  })
})
