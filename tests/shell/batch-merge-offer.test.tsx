import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { makeJpeg, makePng, makeTempDir, pdfPageCount } from '../helpers/fixtures.js'

const ENTER = String.fromCharCode(13)
const DOWN = `${String.fromCharCode(27)}[B`
const SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))

let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  unmount = undefined
})

/** Three pictures dropped in convert mode, PDF chosen, saved into `out`: at Done. */
async function picturesToPdf(out: string) {
  const dir = await makeTempDir()
  const paths = [
    await makeJpeg(dir, 'one.jpg'),
    await makePng(dir, 'two.png'),
    await makeJpeg(dir, 'three.jpg'),
  ]
  const r = render(
    <App
      initialWidth={80}
      initialHeight={30}
      prefs={{ ...DEFAULT_PREFERENCES, theme: 'dark', defaultOutput: out }}
    />,
  )
  unmount = r.unmount
  const frame = () => (r.lastFrame() ?? '').replace(SGR, '')
  const until = async (ok: () => boolean, ms = 15_000) => {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out on:\n${frame()}`)
      await settle(30)
    }
    await settle(120)
  }
  await until(() => frame().includes('1 convert'))
  r.stdin.write(paths.join(' '))
  await until(() => frame().includes('3 images'))
  r.stdin.write(ENTER)
  await until(() => frame().includes('Convert to'))
  for (let i = 0; i < 12 && !/❯ +PDF/.test(frame()); i++) {
    r.stdin.write(DOWN)
    await settle(80)
  }
  expect(frame()).toMatch(/❯ +PDF/)
  r.stdin.write(ENTER)
  await until(() => frame().includes('Save as'))
  r.stdin.write(ENTER)
  await until(() => frame().includes('↵ Home'))
  return { ...r, frame, until }
}

// QA 05 #3 / phase 4a spec §7: a batch of pictures → PDF wrote one PDF each,
// and nothing offered to merge them.
describe('pictures → PDF, several at once', () => {
  it('offers to merge the PDFs at Done, and y makes one PDF of them, in order', async () => {
    const out = await makeTempDir()
    const app = await picturesToPdf(out)
    expect(app.frame()).toMatch(/3 separate PDFs\. Merge them into one\? +y \/ n/)
    app.stdin.write('y')
    const merged = `${basename(out)}-merged.pdf`
    await app.until(() => app.frame().includes(`merged into ${merged}`))
    expect(app.frame()).not.toContain('Merge them into one?')
    expect(await pdfPageCount(join(out, merged))).toBe(3)
    expect((await readdir(out)).sort()).toEqual([merged, 'one.pdf', 'three.pdf', 'two.pdf'].sort())
  }, 40_000)

  it('n leaves the PDFs as they are', async () => {
    const out = await makeTempDir()
    const app = await picturesToPdf(out)
    expect(app.frame()).toContain('Merge them into one?')
    app.stdin.write('n')
    await settle(200)
    expect(app.frame()).not.toContain('Merge them into one?')
    expect((await readdir(out)).sort()).toEqual(['one.pdf', 'three.pdf', 'two.pdf'])
    expect(app.frame()).toContain('↵ Home')
  }, 40_000)
})
