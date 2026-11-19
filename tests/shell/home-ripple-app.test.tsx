import { render } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Home, homeKeys } from '../../src/shell/components/Home.js'
import { Prompt } from '../../src/shell/components/Prompt.js'
import { RIPPLE } from '../../src/shell/home-art.js'
import { setMotionForTests } from '../../src/shell/motion.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK, modePalette } from '../../src/shell/theme.js'
import { IDLE_FREEZE_MS } from '../../src/shell/useAwake.js'

/** Truecolor, read by chalk once at import — so set before Ink loads. */
vi.hoisted(() => {
  process.env.FORCE_COLOR = '3'
})

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching SGR escapes is the point
const ANSI = /\u001b\[[0-9;]*m/g
const plain = (f: string | undefined) => (f ?? '').replace(ANSI, '')
/** Every `·` on the screen: the grid's dots, and a few fixed ones in the words and keys. */
const dots = (f: string | undefined) => plain(f).split('·').length - 1

/** Only the clock and intervals are faked; React schedules on setImmediate. */
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}
const advance = async (ms: number) => {
  vi.advanceTimersByTime(ms)
  await flush()
}
/** As a person watches it: each tick drawn before the next one comes. */
const watch = async (ms: number) => {
  for (let t = 0; t < ms; t += 33) await advance(Math.min(33, ms - t))
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }))
afterEach(() => {
  vi.useRealTimers()
  setMotionForTests(undefined)
})

function home(text = '') {
  const typing = text !== ''
  return (
    <ThemeProvider palette={modePalette(DARK, 'convert')}>
      <Home
        width={80}
        height={24}
        mode="convert"
        typing={typing}
        field={
          <Prompt
            value={text}
            onChange={() => {}}
            onSubmit={() => {}}
            placeholder="or type a path"
            isActive
            variant="home"
            width={80}
          />
        }
        keys={homeKeys({ typing, completions: 0 })}
      />
    </ThemeProvider>
  )
}

/** The screen with the dots still: what motion off draws. */
function stillFrame(text = '') {
  setMotionForTests(false)
  const app = render(home(text))
  const frame = app.lastFrame()
  app.unmount()
  return frame
}

describe('the drop zone’s ripple on the home screen', () => {
  it('starts empty, fills in as the ring crosses, then fades out and comes again', async () => {
    const still = stillFrame()
    setMotionForTests(true)
    const app = render(home())
    await flush()
    // The grid's dots are all missing; only the fixed ones are left.
    const fixed = dots(app.lastFrame())
    expect(dots(still) - fixed).toBeGreaterThan(90)

    await advance(RIPPLE.ring * 0.3)
    const part = dots(app.lastFrame())
    expect(part).toBeGreaterThan(fixed)
    expect(part).toBeLessThan(dots(still))

    await advance(RIPPLE.ring * 0.7 + RIPPLE.hold / 2)
    expect(plain(app.lastFrame())).toBe(plain(still))

    await advance(RIPPLE.hold / 2 + RIPPLE.fade + RIPPLE.gap / 2)
    expect(dots(app.lastFrame())).toBe(fixed)

    await advance(RIPPLE.gap / 2 + RIPPLE.ring * 0.3)
    expect(dots(app.lastFrame())).toBeGreaterThan(fixed)
    app.unmount()
  })

  it('draws nothing while the surface rests full or empty', async () => {
    setMotionForTests(true)
    const app = render(home())
    await flush()
    // Well into the hold: the field is full and nothing on it moves.
    await advance(RIPPLE.ring + RIPPLE.hold * 0.2)
    const held = app.frames.length
    await watch(RIPPLE.hold * 0.6)
    expect(app.frames.length).toBe(held)
    // And in the gap, where it is empty.
    await advance(RIPPLE.hold * 0.2 + RIPPLE.fade + RIPPLE.gap * 0.2)
    const empty = app.frames.length
    await watch(RIPPLE.gap * 0.6)
    expect(app.frames.length).toBe(empty)
    // It still moves when the ring comes again.
    await watch(RIPPLE.gap * 0.2 + RIPPLE.ring * 0.3)
    expect(app.frames.length).toBeGreaterThan(empty)
    app.unmount()
  })

  it('with motion off, is the still surface and does not change', async () => {
    const still = stillFrame()
    setMotionForTests(false)
    const app = render(home())
    await flush()
    expect(app.lastFrame()).toBe(still)
    await advance(RIPPLE.ring / 2)
    expect(app.lastFrame()).toBe(still)
    app.unmount()
  })

  it('holds still, stepped back, while a path is typed', async () => {
    const still = stillFrame('~/Desk')
    setMotionForTests(true)
    const app = render(home('~/Desk'))
    await flush()
    expect(app.lastFrame()).toBe(still)
    await advance(RIPPLE.ring / 2)
    expect(app.lastFrame()).toBe(still)
    app.unmount()
  })

  it('holds its frame after 10 s with no input, and moves again at the next key', async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'],
    })
    expect(IDLE_FREEZE_MS).toBe(10_000)
    setMotionForTests(true)
    const app = render(home())
    await flush()
    // It holds in the ripple's rest, on the full field of dots.
    const at = IDLE_FREEZE_MS % RIPPLE.length
    expect(at).toBeGreaterThanOrEqual(RIPPLE.ring)
    expect(at).toBeLessThan(RIPPLE.ring + RIPPLE.hold)
    // The next ring would draw on every tick, if anything still ran.
    const intoRing = Math.ceil(IDLE_FREEZE_MS / RIPPLE.length) * RIPPLE.length + RIPPLE.ring * 0.4
    await watch(IDLE_FREEZE_MS - 1000)
    expect(app.frames.length).toBeGreaterThan(30)
    await watch(intoRing - (IDLE_FREEZE_MS - 1000))
    // Past 10 s: nothing draws, however long it is left.
    const held = app.lastFrame()
    const count = app.frames.length
    await watch(5000)
    await advance(10 * 60_000)
    expect(app.frames.length).toBe(count)
    expect(app.lastFrame()).toBe(held)
    // A key wakes it (motion.test.tsx: from the frame it held).
    app.stdin.write('x')
    await flush()
    await watch(500)
    expect(app.frames.length).toBeGreaterThan(count)
    expect(app.lastFrame()).not.toBe(held)
    app.unmount()
  })

  it('holds still at once when the window goes behind another, and moves when it comes back', async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'],
    })
    setMotionForTests(true)
    const app = render(home())
    await flush()
    // Into the ring, where every tick draws.
    await watch(RIPPLE.ring * 0.3)
    app.stdin.write('\x1b[O')
    await flush()
    const held = app.lastFrame()
    const count = app.frames.length
    // Well inside the idle timer: only the window going away stopped it.
    await watch(2000)
    expect(app.frames.length).toBe(count)
    expect(app.lastFrame()).toBe(held)
    // Not a key: the report never reaches the field.
    expect(plain(app.lastFrame())).not.toContain('[O')
    app.stdin.write('\x1b[I')
    await flush()
    await watch(500)
    expect(app.frames.length).toBeGreaterThan(count)
    expect(app.lastFrame()).not.toBe(held)
    app.unmount()
  })
})
