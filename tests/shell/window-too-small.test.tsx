// B7 (2026-11): below the smallest window the app lays out in (74 × 18,
// measured), it draws one line — and once the window is big enough again,
// the screen it was on, as it was.
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { MIN_COLUMNS, MIN_ROWS } from '../../src/shell/width.js'
import { makeJpeg, makeTempDir } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms))
const prefs = { ...DEFAULT_PREFERENCES, theme: 'dark' as const }
const lines = (f: string | undefined) =>
  unpaint(f ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '')

describe('a window too small for the app (B7)', () => {
  it('draws one line, "Make the window bigger.", below the smallest width', async () => {
    const app = render(<App initialWidth={MIN_COLUMNS - 1} initialHeight={24} prefs={prefs} />)
    await settle()
    expect(lines(app.lastFrame())).toEqual(['  Make the window bigger.'])
  })

  it('and below the smallest height', async () => {
    const app = render(<App initialWidth={80} initialHeight={MIN_ROWS - 1} prefs={prefs} />)
    await settle()
    expect(lines(app.lastFrame())).toEqual(['  Make the window bigger.'])
  })

  it('draws the app at the smallest size', async () => {
    const app = render(<App initialWidth={MIN_COLUMNS} initialHeight={MIN_ROWS} prefs={prefs} />)
    await settle()
    const frame = unpaint(app.lastFrame() ?? '')
    expect(frame).not.toContain('Make the window bigger.')
    expect(frame).toContain('6 colour')
    expect(frame).toContain('Drop a file here')
  })

  it('comes back to the screen it was on when the window grows again', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'photo.jpg')
    // Sized by the window, as in a terminal, so a resize reaches it.
    const app = render(<App prefs={prefs} />)
    const resize = (columns: number) => {
      Object.defineProperty(app.stdout, 'columns', { value: columns, configurable: true })
      app.stdout.emit('resize')
    }
    resize(80)
    app.stdin.write(jpg)
    await settle()
    app.stdin.write('\r')
    await settle(600)
    expect(unpaint(app.lastFrame() ?? '')).toContain('Convert to')
    resize(60)
    await settle()
    expect(lines(app.lastFrame())).toEqual(['  Make the window bigger.'])
    // Keys go nowhere while it shows: esc would have left Convert to.
    app.stdin.write('\u001b')
    await settle()
    resize(80)
    await settle()
    expect(unpaint(app.lastFrame() ?? '')).toContain('Convert to')
  })
})
