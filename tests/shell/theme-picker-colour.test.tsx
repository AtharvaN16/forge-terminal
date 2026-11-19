import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import { ThemePicker } from '../../src/shell/components/ThemePicker.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK, LIGHT, modePalette, NEUTRAL } from '../../src/shell/theme.js'

vi.hoisted(() => {
  process.env.FORCE_COLOR = '3'
  process.env.NO_COLOR = ''
})

const fgOf = (hex: string) =>
  `\u001b[38;2;${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(';')}m`

describe('the theme picker is a setting: the commands’ gold', () => {
  it.each([
    ['dark', DARK],
    ['light', LIGHT],
  ] as const)(
    'marks the highlighted row with a plain ❯ in the text colour, not the mode’s colour (%s)',
    (_, p) => {
      const { lastFrame } = render(
        <ThemeProvider palette={modePalette(p, 'convert')}>
          <ThemePicker width={60} onChoose={() => {}} />
        </ThemeProvider>,
      )
      const row = (lastFrame() ?? '').split('\n').find((l) => l.includes('Dark')) ?? ''
      expect(row).toContain(`${fgOf(p.fg)}❯`)
      expect(row).not.toContain(fgOf(p.modeConvert))
    },
  )
})

describe('the first-run picker’s keys (B8)', () => {
  const SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
  const first = () =>
    render(
      <ThemeProvider palette={NEUTRAL}>
        <ThemePicker width={80} onChoose={() => {}} />
      </ThemeProvider>,
    ).lastFrame() ?? ''

  it('draws them as filled caps with their own text colour, whatever the terminal’s background', () => {
    const raw = first()
    // ANSI white behind, black on it: no truecolour fill is asserted before
    // the theme is known, and the cap reads the same on a dark or light terminal.
    const E = String.fromCharCode(27)
    const capped = [
      `${E}[30;47m ↵ `,
      `${E}[47;30m ↵ `,
      `${E}[47m${E}[30m ↵ `,
      `${E}[30m${E}[47m ↵ `,
    ]
    expect(capped.some((c) => raw.includes(c))).toBe(true)
    expect(raw.replace(SGR, '')).not.toContain('[↵]')
  })

  it('brackets them under NO_COLOR', () => {
    const before = process.env.NO_COLOR
    process.env.NO_COLOR = '1'
    try {
      expect(first().replace(SGR, '')).toContain('[↵] confirm')
    } finally {
      process.env.NO_COLOR = before
    }
  })
})
