import { describe, expect, it } from 'vitest'
import { FOCUS_OFF, FOCUS_ON, isFocusIn } from '../../src/shell/focus.js'
import { isStrayEscapeSequence } from '../../src/shell/mouse.js'

describe('focus reports', () => {
  it('asks for and stops focus reporting with DECSET 1004', () => {
    expect(FOCUS_ON).toBe('\x1b[?1004h')
    expect(FOCUS_OFF).toBe('\x1b[?1004l')
  })

  it('knows the window coming back to the front', () => {
    expect(isFocusIn('\x1b[I')).toBe(true)
    expect(isFocusIn('\x1b[O')).toBe(false)
    expect(isFocusIn('I')).toBe(false)
  })

  it('never lets a focus report be typed into a field', () => {
    expect(isStrayEscapeSequence('[I')).toBe(true)
    expect(isStrayEscapeSequence('[O')).toBe(true)
    // Brackets stay typeable: they are legal in file names.
    expect(isStrayEscapeSequence('[In')).toBe(false)
    expect(isStrayEscapeSequence('[')).toBe(false)
  })
})

describe('focus reporting is shared', () => {
  it('turns on with the first holder and off only with the last', async () => {
    const { holdReporting } = await import('../../src/shell/focus.js')
    const writes: string[] = []
    const tty = {
      isTTY: true,
      write: (t: string) => writes.push(t),
    } as unknown as NodeJS.WriteStream
    const a = holdReporting(tty)
    const b = holdReporting(tty)
    expect(writes).toEqual([FOCUS_ON])
    a()
    a()
    expect(writes).toEqual([FOCUS_ON])
    b()
    expect(writes).toEqual([FOCUS_ON, FOCUS_OFF])
    const c = holdReporting(tty)
    expect(writes).toEqual([FOCUS_ON, FOCUS_OFF, FOCUS_ON])
    c()
  })

  it('never writes into piped output', async () => {
    const { holdReporting } = await import('../../src/shell/focus.js')
    const writes: string[] = []
    const pipe = {
      isTTY: false,
      write: (t: string) => writes.push(t),
    } as unknown as NodeJS.WriteStream
    holdReporting(pipe)()
    expect(writes).toEqual([])
  })
})
