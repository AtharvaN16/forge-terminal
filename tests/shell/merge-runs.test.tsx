import { Box } from 'ink'
import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import { Runs } from '../../src/shell/components/Home.js'
import {
  brandRows,
  mergeRuns,
  type Row,
  stagedCardRows,
  surfaceRows,
  tabRows,
} from '../../src/shell/home-art.js'
import { Text } from '../../src/shell/Text.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import {
  colourProp,
  DARK,
  LIGHT,
  modePalette,
  NEUTRAL,
  type Palette,
} from '../../src/shell/theme.js'

/** Truecolor, read by chalk once at import — so set before Ink loads. */
vi.hoisted(() => {
  process.env.FORCE_COLOR = '3'
})

describe('mergeRuns', () => {
  it('joins neighbours drawn alike into one run', () => {
    const row: Row = [
      { text: ' ', bg: '#2c2c2c' },
      { text: ' ', bg: '#2c2c2c' },
      { text: '·', fg: '#808080', bg: '#2c2c2c' },
      { text: '·', fg: '#808080', bg: '#2c2c2c' },
      { text: ' ', bg: '#2c2c2c' },
    ]
    expect(mergeRuns(row)).toEqual([
      { text: '  ', bg: '#2c2c2c' },
      { text: '··', fg: '#808080', bg: '#2c2c2c' },
      { text: ' ', bg: '#2c2c2c' },
    ])
  })

  it('keeps apart runs that differ in colour, background or weight', () => {
    const row: Row = [
      { text: 'a', fg: '#ffffff' },
      { text: 'b', fg: '#fffffe' },
      { text: 'c', fg: '#fffffe', bg: '#000000' },
      { text: 'd', fg: '#fffffe', bg: '#000000', bold: true },
    ]
    expect(mergeRuns(row)).toEqual(row)
  })

  it('takes no colour and an empty colour as the same, and no weight as not bold', () => {
    expect(
      mergeRuns([
        { text: 'a', fg: '' },
        { text: 'b' },
        { text: 'c', bold: false },
        { text: 'd', bg: '' },
      ]),
    ).toEqual([{ text: 'abcd', fg: '' }])
  })

  it('leaves the row it was given alone', () => {
    const row: Row = [
      { text: 'a', fg: '#ffffff' },
      { text: 'b', fg: '#ffffff' },
    ]
    mergeRuns(row)
    expect(row).toEqual([
      { text: 'a', fg: '#ffffff' },
      { text: 'b', fg: '#ffffff' },
    ])
  })
})

describe('Runs', () => {
  it('draws a merged row exactly as it drew each cell on its own', () => {
    const palette = modePalette(DARK, 'convert')
    const rows = surfaceRows({
      width: 120,
      rows: 12,
      palette,
      mode: 'convert',
      typing: false,
      kinds: 'images',
    })
    const drawn = (row: Row) => {
      const app = render(
        <ThemeProvider palette={palette}>
          <Runs row={row} />
        </ThemeProvider>,
      )
      const frame = app.lastFrame()
      app.unmount()
      return frame
    }
    for (const row of rows) expect(drawn(mergeRuns(row))).toBe(drawn(row))
  })
})

/** Each cell of a drawn frame as the terminal shows it: glyph, colour, background, weight. */
function cells(frame: string): string[] {
  const out: string[] = []
  let fg = ''
  let bg = ''
  let bold = false
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reads SGR codes
  const re = /\u001b\[([0-9;]*)m|([^\u001b])/gu
  for (const m of frame.matchAll(re)) {
    if (m[2] !== undefined) {
      out.push(`${m[2]}|${fg}|${bg}|${bold}`)
      continue
    }
    const p = (m[1] ?? '').split(';')
    for (let i = 0; i < p.length; i++) {
      const c = p[i] ?? ''
      if (c === '38' || c === '48') {
        const n = p[i + 1] === '5' ? 3 : 5
        const v = p.slice(i, i + n).join(';')
        if (c === '38') fg = v
        else bg = v
        i += n - 1
      } else if (c === '39') fg = ''
      else if (c === '49') bg = ''
      else if (c === '1') bold = true
      else if (c === '22') bold = false
      else if (c === '0' || c === '') {
        fg = ''
        bg = ''
        bold = false
      } else if (/^(3|4|9|10)[0-7]$/.test(c)) {
        if (c.startsWith('3') || c.startsWith('9')) fg = c
        else bg = c
      }
    }
  }
  return out
}

/** How Runs drew a row before: every run its own Text, with its own colours. */
function EachRunAlone({ row }: { row: Row }) {
  return (
    <Box flexShrink={0}>
      <Text wrap="truncate">
        {mergeRuns(row).map((run, i) => (
          <Text
            // biome-ignore lint/suspicious/noArrayIndexKey: positional
            key={i}
            color={colourProp(run.fg ?? '')}
            backgroundColor={colourProp(run.bg ?? '')}
            bold={run.bold ?? false}
          >
            {run.text}
          </Text>
        ))}
      </Text>
    </Box>
  )
}

describe('Runs draws a stretch of one background as one Text', () => {
  const drawn = (palette: Palette, node: React.ReactElement) => {
    // On a painted Box, as the app is: a Text with no background of its own
    // takes the Box's, and so would each run's.
    const app = render(
      <ThemeProvider palette={palette}>
        <Box backgroundColor={palette.canvas || undefined} width={110}>
          {node}
        </Box>
      </ThemeProvider>,
    )
    const frame = app.lastFrame() ?? ''
    app.unmount()
    return frame
  }
  const rowsOf = (palette: Palette): Row[] => [
    ...brandRows({ width: 100, palette, mode: 'convert' }),
    ...tabRows({ palette, mode: 'compress' }),
    ...surfaceRows({
      width: 100,
      rows: 8,
      palette,
      mode: 'edit',
      typing: false,
      kinds: 'images',
      ripple: 900,
    }),
    ...stagedCardRows({
      width: 100,
      rows: 8,
      palette,
      mode: 'convert',
      file: { name: 'photo.jpg', tag: 'JPEG', size: '2.1 MB', facts: '4032×3024 · 2.1 MB' },
    }),
    [
      { text: 'a', fg: '#ff0000', bg: '#000000' },
      { text: 'b', bg: '#000000', bold: true },
      { text: 'c' },
      { text: 'd', fg: '#00ff00', bg: '#111111' },
      { text: 'e', fg: '#0000ff', bg: '#111111', bold: true },
      { text: 'f', bg: '#222222' },
      { text: 'g', fg: 'gray' },
      { text: 'h', fg: 'yellow', bold: true },
      { text: 'i', fg: '#123456' },
    ],
  ]

  it('draws every cell as each run on its own did, on every theme', () => {
    for (const base of [DARK, LIGHT, NEUTRAL]) {
      const palette = modePalette(base, 'convert')
      for (const row of rowsOf(palette)) {
        expect(cells(drawn(palette, <Runs row={row} />))).toEqual(
          cells(drawn(palette, <EachRunAlone row={row} />)),
        )
      }
    }
  })

  it('makes a Text a background, not a Text a dot', () => {
    const palette = modePalette(DARK, 'convert')
    const [, row = []] = surfaceRows({
      width: 120,
      rows: 8,
      palette,
      mode: 'convert',
      typing: false,
      kinds: 'images',
    })
    const texts = (node: React.ReactNode): number => {
      if (Array.isArray(node)) return node.reduce((n, c) => n + texts(c), 0)
      if (node === null || typeof node !== 'object' || !('props' in node)) return 0
      const el = node as React.ReactElement<{ children?: React.ReactNode }>
      return (el.type === Text ? 1 : 0) + texts(el.props.children)
    }
    // The row, the margin, and the panel's fill under all of its dots.
    expect(texts(Runs.type({ row }))).toBe(3)
  })
})
