// B6 (2026-11): a key row that does not fit drops whole pairs, in priority
// order — the footnote's ctrl-c and mode keys first, then the screen's own
// lowest keys from the right — keeping ↵ and esc with their words. Arrows
// may lose their words first. One line always.
import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import { HintBar } from '../../src/shell/components/HintBar.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK } from '../../src/shell/theme.js'

type Pairs = Array<[string, string]>
const keyRow = (pairs: Pairs, width: number) => {
  const rows = (
    render(
      <ThemeProvider palette={DARK}>
        <HintBar width={width} pairs={pairs} />
      </ThemeProvider>,
    ).lastFrame() ?? ''
  ).split('\n')
  for (const r of rows) expect(r.length).toBeLessThanOrEqual(width)
  return rows.at(-1) ?? ''
}

const crop: Pairs = [
  ['←→↑↓', 'move'],
  ['+−', 'zoom'],
  ['r', 'reset'],
  ['↵', 'confirm'],
  ['esc', 'back'],
]

describe('a key row too wide for the window (B6)', () => {
  it('keeps ↵ and esc with their words, dropping lower keys whole', () => {
    const row = keyRow(crop, 40)
    expect(row).toContain('↵  confirm')
    expect(row).toContain('esc back')
    expect(row).not.toContain('ctrl-c')
    // No pair is cut in two.
    expect(row).not.toMatch(/…/)
    expect(row).not.toMatch(/ r +$/)
  })

  it('drops quit and the mode keys before esc', () => {
    const pairs: Pairs = [
      ['↑↓', 'choose'],
      ['↵', 'confirm'],
      ['1–6', 'mode'],
      ['esc', 'back'],
    ]
    const row = keyRow(pairs, 40)
    expect(row).toContain('↵  confirm')
    expect(row).toContain('esc back')
    expect(row).not.toContain('1–6')
    expect(row).not.toContain('ctrl-c')
  })

  it('lets arrows go glyph-only before dropping a key whole', () => {
    const pairs: Pairs = [
      ['↑↓', 'folder'],
      ['↵', 'save'],
      ['tab', 'make default'],
      ['esc', 'back'],
    ]
    const row = keyRow(pairs, 50)
    expect(row).toContain('↵  save')
    expect(row).toContain('tab  make default')
    expect(row).toContain('↑↓')
    expect(row).not.toContain('folder')
    expect(row).toContain('esc back')
  })

  it('keeps every pair where they fit, as before', () => {
    expect(keyRow(crop, 100)).toMatch(
      /←→↑↓ {2}move {3}\+− {2}zoom {3}r {2}reset {3}↵ {2}confirm +esc back · ctrl-c quit/,
    )
  })
})
