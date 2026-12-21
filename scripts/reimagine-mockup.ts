/**
 * Re-imagining Forge's look: eight visual directions, each drawn as the same
 * three moments (Home → pick a format → Done) at 80 × 26, beside today's real
 * screens. Only the look changes; the steps and words stay today's.
 *
 *   FORCE_COLOR=3 FORGE_NO_FIND=1 npx tsx scripts/readme-assets-capture.tsx   (today's frames → /tmp/forge-readme)
 *   npx tsx scripts/reimagine-mockup.ts → mockups/reimagine-2026-12.html
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { feedbackPage, type PageConcept } from './feedback-page.js'

export const W = 80
export const H = 26

export interface Cell {
  ch: string
  fg?: string | undefined
  bg?: string | undefined
  b?: boolean | undefined
}
export type Grid = Cell[][]
export const len = (t: string) => [...t].length

export function lerp(a: string, b: string, k: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16)
  const c = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}
export function grad(stops: string[], k: number): string {
  if (stops.length === 1) return stops[0] as string
  const t = Math.max(0, Math.min(1, k)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(t))
  return lerp(stops[i] as string, stops[i + 1] as string, t - i)
}

export type Part = [text: string, fg?: string, bg?: string, bold?: boolean]

export class Screen {
  g: Grid
  constructor(
    public bg: string,
    public fg: string,
  ) {
    this.g = Array.from({ length: H }, () => Array.from({ length: W }, () => ({ ch: ' ', bg })))
  }
  put(x: number, y: number, t: string, fg?: string, bg?: string, b = false): number {
    let i = x
    for (const ch of t) {
      const row = this.g[y]
      if (row && i >= 0 && i < W) {
        const u = row[i] as Cell
        row[i] = { ch, fg, bg: bg ?? u.bg, b }
      }
      i++
    }
    return i
  }
  seq(x: number, y: number, parts: Part[]): number {
    let i = x
    for (const [t, fg, bg, b] of parts) i = this.put(i, y, t, fg, bg, b)
    return i
  }
  right(end: number, y: number, parts: Part[]): number {
    const n = parts.reduce((s, p) => s + len(p[0]), 0)
    this.seq(end - n, y, parts)
    return end - n
  }
  center(y: number, parts: Part[], x0 = 0, w = W): void {
    const n = parts.reduce((s, p) => s + len(p[0]), 0)
    this.seq(x0 + Math.floor((w - n) / 2), y, parts)
  }
  fill(x: number, y: number, w: number, h: number, bg: string, ch = ' ', fg?: string): void {
    for (let r = y; r < y + h; r++)
      for (let c = x; c < x + w; c++) {
        const row = this.g[r]
        if (row && c >= 0 && c < W) row[c] = { ch, fg, bg }
      }
  }
  hline(x: number, y: number, w: number, ch: string, fg: string, bg?: string): void {
    this.put(x, y, ch.repeat(Math.max(0, w)), fg, bg)
  }
  box(
    x: number,
    y: number,
    w: number,
    h: number,
    style: 'round' | 'single' | 'double' | 'heavy' | 'ascii',
    fg: string,
    bg?: string,
  ): void {
    const S = {
      round: '╭╮╰╯─│',
      single: '┌┐└┘─│',
      double: '╔╗╚╝═║',
      heavy: '┏┓┗┛━┃',
      ascii: '++++-|',
    }[style]
    const [tl, tr, bl, br, hz, vt] = [...S] as string[]
    if (bg) this.fill(x, y, w, h, bg)
    this.put(x, y, tl + hz.repeat(w - 2) + tr, fg, bg)
    this.put(x, y + h - 1, bl + hz.repeat(w - 2) + br, fg, bg)
    for (let r = y + 1; r < y + h - 1; r++) {
      this.put(x, r, vt, fg, bg)
      this.put(x + w - 1, r, vt, fg, bg)
    }
  }
  /** Spaces on a fill, coloured along the run: a bar with no seams. */
  bar(x: number, y: number, w: number, stops: string[], of = w): void {
    for (let i = 0; i < w; i++) this.fill(x + i, y, 1, 1, grad(stops, of <= 1 ? 0 : i / (of - 1)))
  }
  /** A 5 × 7 pixel font, each pixel `sx` cells by `sy` rows of fill. */
  big(
    x: number,
    y: number,
    text: string,
    sx: number,
    sy: number,
    colour: string | ((i: number) => string),
  ): number {
    let at = x
    ;[...text].forEach((ch, n) => {
      const glyph = FONT[ch] ?? FONT[' ']
      glyph?.forEach((row, r) =>
        [...row].forEach((p, c) => {
          if (p === '#')
            this.fill(
              at + c * sx,
              y + r * sy,
              sx,
              sy,
              typeof colour === 'string' ? colour : colour(n),
            )
        }),
      )
      at += (glyph?.[0]?.length ?? 5) * sx + sx
    })
    return at - sx
  }
  /** The sample photo (IMG_2041.jpg's own gradient), one colour a cell. */
  photo(x: number, y: number, w: number, h: number): void {
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        const u = c / (w - 1)
        const v = r / (h - 1)
        const wave = Math.sin(u * 19) * 22 + Math.cos(v * 17) * 22
        const k = (n: number) =>
          Math.max(0, Math.min(255, Math.round(n)))
            .toString(16)
            .padStart(2, '0')
        this.fill(
          x + c,
          y + r,
          1,
          1,
          `#${k(u * 200 + 30 + wave)}${k(v * 160 + 50 + wave)}${k(180 - u * 90 + wave)}`,
        )
      }
  }
}

export const FONT: Record<string, string[]> = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '%': ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
}

// ─── The same facts on every screen ────────────────────────────────────────

export const FILE = 'IMG_2041.jpg'
export const FACTS = 'JPEG · 4032×3024 · 3.2 MB'
export const KINDS = 'Images · Video · Audio · Documents · Links'
export const MODES = ['convert', 'compress', 'pdf', 'edit', 'transcribe', 'colour']
export const TARGETS = ['PNG', 'WebP', 'AVIF', 'GIF', 'TIFF', 'PDF']
export const SEL = 1
export const PLACEHOLDER = 'search or enter a file path…'
export const CYAN = '#55c7d9'

// ─── A · Ember: one heat colour, no mode colours ──────────────────────────

export const EMBER = {
  bg: '#141414',
  fg: '#ececec',
  dim: '#9c9c9c',
  faint: '#383838',
  heat: ['#ff3d1f', '#ff7a2e', '#ffb347', '#ffe0a3'],
  hot: '#ffb070',
  band: '#261a13',
}

export function emberHead(s: Screen, crumb: Part[]): void {
  const E = EMBER
  s.seq(4, 1, [['forge', E.fg, undefined, true], ...crumb])
  s.hline(4, 2, 72, '─', E.faint)
}
export function emberKeys(s: Screen, left: Part[], right: Part[]): void {
  s.hline(4, 24, 72, '─', EMBER.faint)
  s.seq(4, 25, left)
  s.right(76, 25, right)
}
export function emberHome(): Grid {
  const E = EMBER
  const s = new Screen(E.bg, E.fg)
  s.put(4, 1, 'forge', E.fg, undefined, true)
  let x = 14
  MODES.forEach((m, i) => {
    s.put(x, 1, m, i === 0 ? E.fg : E.dim, undefined, i === 0)
    x += len(m) + 3
  })
  s.right(76, 1, [['/ menu', E.dim]])
  s.hline(4, 2, 72, '─', E.faint)
  for (let i = 0; i < 7; i++) s.put(14 + i, 2, '━', grad(E.heat, i / 6))
  // The drop area: four corners, nothing else.
  s.put(4, 5, '┌──', E.dim)
  s.put(73, 5, '──┐', E.dim)
  s.put(4, 16, '└──', E.dim)
  s.put(73, 16, '──┘', E.dim)
  s.center(9, [['↓', E.heat[1]]])
  s.center(10, [['Drop a file here', E.fg, undefined, true]])
  s.center(12, [[KINDS, E.dim]])
  s.seq(4, 19, [
    ['›', E.heat[1], undefined, true],
    [' '],
    [' ', undefined, E.heat[1]],
    [' '],
    [PLACEHOLDER, E.dim],
  ])
  s.hline(4, 20, 72, '─', E.faint)
  s.put(68, 21, 'v0.7.0', E.faint)
  emberKeys(
    s,
    [],
    [
      ['tab', E.fg],
      [' supported formats · ', E.dim],
      ['1–6 ←→', E.fg],
      [' mode · ', E.dim],
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}
export function emberPick(): Grid {
  const E = EMBER
  const s = new Screen(E.bg, E.fg)
  emberHead(s, [
    [' › convert › ', E.dim],
    [FILE, E.fg],
  ])
  s.right(76, 1, [['Format', E.hot]])
  s.put(4, 4, FILE, E.fg, undefined, true)
  s.put(4, 5, FACTS, E.dim)
  s.put(4, 8, 'Convert to', E.dim)
  TARGETS.forEach((t, i) => {
    const y = 10 + i
    if (i === SEL) {
      s.fill(4, y, 72, 1, E.band)
      s.put(4, y, '▌', E.heat[1])
      s.put(6, y, t, E.hot, undefined, true)
      s.seq(36, y, [
        ['2.4 MB', E.fg],
        ['  23% smaller', E.dim],
      ])
    } else s.put(6, y, t, E.fg)
  })
  s.put(4, 18, 'was', E.dim)
  s.bar(10, 18, 40, ['#3a3a3a'])
  s.put(52, 18, '3.2 MB', E.dim)
  s.put(4, 20, 'now', E.dim)
  s.bar(10, 20, 31, E.heat, 40)
  s.put(52, 20, '2.4 MB', E.fg, undefined, true)
  emberKeys(
    s,
    [
      ['↑↓', E.fg],
      [' choose   ', E.dim],
      ['↵', E.fg],
      [' confirm', E.dim],
    ],
    [
      ['esc', E.fg],
      [' remove file · ', E.dim],
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}
export function emberDone(): Grid {
  const E = EMBER
  const s = new Screen(E.bg, E.fg)
  emberHead(s, [
    [' › convert › ', E.dim],
    ['Done', E.fg],
  ])
  s.right(76, 1, [['WebP · 80', E.hot]])
  s.seq(4, 5, [
    ['✓ ', E.heat[1], undefined, true],
    ['IMG_2041.webp', E.fg, undefined, true],
  ])
  s.put(6, 6, '~/Converted', E.dim)
  s.put(4, 9, 'was', E.dim)
  s.bar(10, 9, 40, ['#3a3a3a'])
  s.put(52, 9, '3.2 MB', E.dim)
  s.put(4, 11, 'now', E.dim)
  s.bar(10, 11, 31, E.heat, 40)
  s.put(52, 11, '2.4 MB', E.fg, undefined, true)
  s.seq(10, 13, [['727 KB saved · 23% smaller', E.hot]])
  const acts: Part[] = [
    ['o', E.hot, undefined, true],
    [' open   ', E.dim],
    ['f', E.hot, undefined, true],
    [' finder   ', E.dim],
    ['p', E.hot, undefined, true],
    [' save as preset   ', E.dim],
    ['e', E.hot, undefined, true],
    [' continue editing', E.dim],
  ]
  s.seq(4, 18, acts)
  s.right(76, 18, [[' ↵ Home ', '#141414', E.heat[1], true]])
  emberKeys(
    s,
    [
      ['←→', E.fg],
      [' choose   ', E.dim],
      ['↵', E.fg],
      [' confirm', E.dim],
    ],
    [
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}

// ─── B · Windows: menu bar, framed windows, dialogs with shadows ──────────

export const WIN = {
  desk: '#181818',
  deskDot: '#262626',
  bar: '#c8c8c8',
  ink: '#121212',
  hot: '#b3261e',
  win: '#2b2b2b',
  fg: '#e7e7e7',
  dim: '#9a9a9a',
  shadow: '#080808',
  dlg: '#c8c8c8',
  list: '#2b2b2b',
}

export function winDesk(s: Screen, active: string, status: Part[]): void {
  const B = WIN
  s.fill(0, 1, W, 24, B.desk, '░', B.deskDot)
  s.fill(0, 0, W, 1, B.bar)
  let x = s.seq(1, 0, [[' ≡ ', B.ink, B.bar, true]])
  for (const m of ['Convert', 'Compress', 'PDF', 'Edit', 'Transcribe', 'Colour']) {
    const on = m === active
    const bg = on ? CYAN : B.bar
    x = s.seq(x, 0, [
      [' ', B.ink, bg],
      [m[0] as string, on ? B.ink : B.hot, bg, on],
      [m.slice(1) + ' ', B.ink, bg, on],
    ])
  }
  s.right(79, 0, [[' / Menu ', B.ink, B.bar]])
  s.fill(0, 25, W, 1, B.bar)
  s.seq(1, 25, status)
}
export const winKey = (k: string, label: string): Part[] => [
  [` ${k}`, WIN.hot, WIN.bar, true],
  [` ${label} `, WIN.ink, WIN.bar],
]
export function winShadow(s: Screen, x: number, y: number, w: number, h: number): void {
  s.fill(x + w, y + 1, 2, h, WIN.shadow)
  s.fill(x + 2, y + h, w, 1, WIN.shadow)
}
export function winMain(s: Screen, dimmed: boolean): void {
  const B = WIN
  const edge = dimmed ? '#5a5a5a' : '#e7e7e7'
  s.box(3, 2, 74, 20, 'double', edge, B.win)
  winShadow(s, 3, 2, 74, 20)
  s.seq(5, 2, [
    ['[', edge, B.win],
    ['■', dimmed ? '#5a5a5a' : CYAN, B.win],
    [']', edge, B.win],
  ])
  s.center(2, [[' Convert ', dimmed ? '#7a7a7a' : B.fg, B.win, true]], 3, 74)
  s.right(75, 2, [[' v0.7.0 ', dimmed ? '#5a5a5a' : B.dim, B.win]])
  if (dimmed) return
  s.center(
    8,
    [
      ['↓  ', CYAN],
      ['Drop a file here', B.fg, undefined, true],
    ],
    3,
    74,
  )
  s.center(10, [[KINDS, B.dim]], 3, 74)
  s.put(6, 15, 'File', B.fg)
  s.fill(12, 15, 50, 1, '#141414')
  s.seq(12, 15, [
    [' › ', CYAN, '#141414'],
    [PLACEHOLDER, '#6a6a6a', '#141414'],
  ])
  s.put(66, 15, ' Open ', B.ink, CYAN, true)
  s.put(72, 15, '▄', B.shadow)
  s.put(67, 16, '▀▀▀▀▀▀', B.shadow)
}
export function winHome(): Grid {
  const s = new Screen(WIN.desk, WIN.fg)
  winDesk(s, 'Convert', [
    ...winKey('Tab', 'Formats'),
    ...winKey('1–6', 'Mode'),
    ...winKey('↵', 'Open'),
    ...winKey('Ctrl-C', 'Quit'),
  ])
  winMain(s, false)
  return s.g
}
export function winDialog(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
): void {
  const B = WIN
  s.box(x, y, w, h, 'double', B.ink, B.dlg)
  winShadow(s, x, y, w, h)
  s.seq(x + 2, y, [
    ['[', B.ink, B.dlg],
    ['■', B.hot, B.dlg],
    [']', B.ink, B.dlg],
  ])
  s.center(y, [[` ${title} `, B.ink, B.dlg, true]], x, w)
}
export function winButton(s: Screen, x: number, y: number, label: string, on: boolean): number {
  const B = WIN
  s.put(x, y, ` ${label} `, on ? B.ink : B.fg, on ? CYAN : '#5c5c5c', on)
  const w = len(label) + 2
  s.put(x + w, y, '▄', '#1a1a1a', B.dlg)
  s.put(x + 1, y + 1, '▀'.repeat(w), '#1a1a1a', B.dlg)
  return x + w + 3
}
export function winPick(): Grid {
  const B = WIN
  const s = new Screen(B.desk, B.fg)
  winDesk(s, 'Convert', [
    ...winKey('↑↓', 'Choose'),
    ...winKey('↵', 'Convert'),
    ...winKey('Esc', 'Remove file'),
    ...winKey('Ctrl-C', 'Quit'),
  ])
  winMain(s, true)
  winDialog(s, 13, 5, 54, 16, 'Convert to')
  s.seq(16, 7, [
    [FILE, B.ink, B.dlg, true],
    [`  ${FACTS}`, '#4a4a4a', B.dlg],
  ])
  s.fill(16, 9, 26, 7, B.list)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(16, 10 + i - 1, ` ${t}`.padEnd(25), on ? B.ink : B.fg, on ? CYAN : B.list, on)
  })
  s.put(41, 9, '▲', B.ink, '#8a8a8a')
  s.fill(41, 10, 1, 5, '#8a8a8a', '▒', '#5a5a5a')
  s.put(41, 11, '■', B.ink, '#8a8a8a')
  s.put(41, 15, '▼', B.ink, '#8a8a8a')
  s.put(45, 9, 'Estimate', B.ink, B.dlg, true)
  s.put(45, 11, '2.4 MB', B.ink, B.dlg, true)
  s.put(45, 12, '23% smaller', '#4a4a4a', B.dlg)
  const x = winButton(s, 38, 18, 'Convert', true)
  winButton(s, x, 18, 'Cancel', false)
  return s.g
}
export function winDone(): Grid {
  const B = WIN
  const s = new Screen(B.desk, B.fg)
  winDesk(s, 'Convert', [
    ...winKey('←→', 'Choose'),
    ...winKey('↵', 'Confirm'),
    ...winKey('Ctrl-C', 'Quit'),
  ])
  winMain(s, true)
  winDialog(s, 9, 5, 62, 15, 'Done')
  s.seq(13, 7, [
    ['✓ ', '#1d7a33', B.dlg, true],
    ['IMG_2041.webp', B.ink, B.dlg, true],
  ])
  s.put(15, 8, '~/Converted', '#4a4a4a', B.dlg)
  s.seq(13, 10, [
    ['Was  ', '#4a4a4a', B.dlg],
    ['3.2 MB', B.ink, B.dlg],
  ])
  s.seq(13, 11, [
    ['Now  ', '#4a4a4a', B.dlg],
    ['2.4 MB', B.ink, B.dlg, true],
    ['   727 KB saved · 23% smaller', '#1d7a33', B.dlg],
  ])
  s.fill(13, 13, 54, 1, '#8a8a8a', '░', '#6a6a6a')
  s.fill(13, 13, 41, 1, '#1d7a33')
  let x = winButton(s, 12, 16, 'Open', false)
  x = winButton(s, x - 1, 16, 'Finder', false)
  x = winButton(s, x - 1, 16, 'Save as preset', false)
  x = winButton(s, x - 1, 16, 'Edit', false)
  winButton(s, x - 1, 16, 'Home', true)
  return s.g
}

// ─── C · Soft: pills, rounded borders, one calm column ────────────────────

export const SOFT = {
  bg: '#171717',
  fg: '#ececec',
  dim: '#8a8a8a',
  faint: '#3a3a3a',
  pink: '#ff87b7',
  pinkDim: '#c76b93',
  violet: '#a78bfa',
  mint: '#7ee0b8',
  dark: '#171717',
  chip: '#262626',
}
export const softHelp = (s: Screen, parts: [string, string][]) => {
  let x = 12
  parts.forEach(([k, l], i) => {
    x = s.seq(x, 25, [
      [k, '#c4c4c4'],
      [` ${l}`, '#6a6a6a'],
    ])
    if (i < parts.length - 1) x = s.put(x, 25, ' • ', '#3f3f3f')
  })
}
export function softHome(): Grid {
  const C = SOFT
  const s = new Screen(C.bg, C.fg)
  s.seq(12, 2, [
    [' forge ', C.dark, C.pink, true],
    [' v0.7.0', C.dim],
  ])
  let x = 12
  MODES.forEach((m, i) => {
    x = i === 0 ? s.put(x, 5, ` ${m} `, C.dark, C.violet, true) + 1 : s.put(x + 1, 5, m, C.dim) + 1
  })
  s.right(68, 2, [['/ menu', C.dim]])
  s.box(12, 8, 56, 9, 'round', C.faint)
  s.center(
    11,
    [
      ['↓ ', C.pink],
      ['Drop a file here', C.fg, undefined, true],
    ],
    12,
    56,
  )
  s.center(13, [[KINDS, C.dim]], 12, 56)
  s.box(12, 19, 56, 3, 'round', C.violet)
  s.seq(14, 20, [
    ['› ', C.pink, undefined, true],
    [PLACEHOLDER, C.dim],
  ])
  softHelp(s, [
    ['tab', 'formats'],
    ['1–6', 'mode'],
    ['ctrl-c', 'quit'],
  ])
  return s.g
}
export function softPick(): Grid {
  const C = SOFT
  const s = new Screen(C.bg, C.fg)
  s.seq(12, 2, [
    [' forge ', C.dark, C.pink, true],
    [' '],
    [' convert ', C.dark, C.violet, true],
    ['  ' + FILE, C.fg],
  ])
  s.put(12, 4, FACTS, C.dim)
  s.put(12, 7, 'Convert to', C.fg, undefined, true)
  TARGETS.forEach((t, i) => {
    const y = 9 + i * 2
    if (i === SEL) {
      s.put(12, y, '│', C.pink)
      s.put(14, y, t, C.pink, undefined, true)
      s.right(68, y, [['2.4 MB · 23% smaller', C.pinkDim]])
    } else s.put(14, y, t, C.fg)
  })
  s.center(
    22,
    [
      ['• ', C.fg],
      ['• •', C.faint],
    ],
    12,
    56,
  )
  softHelp(s, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
    ['esc', 'remove file'],
    ['ctrl-c', 'quit'],
  ])
  return s.g
}
export function softDone(): Grid {
  const C = SOFT
  const s = new Screen(C.bg, C.fg)
  s.seq(12, 2, [[' forge ', C.dark, C.pink, true], [' '], [' convert ', C.dark, C.violet, true]])
  s.box(12, 5, 56, 10, 'round', C.mint)
  s.put(15, 7, ' ✓ done ', C.dark, C.mint, true)
  s.put(15, 9, 'IMG_2041.webp', C.fg, undefined, true)
  s.put(15, 10, '~/Converted', C.dim)
  s.seq(15, 12, [
    ['3.2 MB', C.dim],
    [' → ', C.pink],
    ['2.4 MB', C.fg, undefined, true],
  ])
  s.right(65, 12, [['−23%', C.mint, undefined, true]])
  let x = 12
  let y = 18
  for (const [k, l, on] of [
    ['↵', 'Home', true],
    ['o', 'open', false],
    ['f', 'finder', false],
    ['p', 'save as preset', false],
    ['e', 'continue editing', false],
  ] as const) {
    if (x + len(l) + 4 > 68) [x, y] = [12, y + 2]
    x = s.put(x, y, ` ${k} ${l} `, on ? C.dark : '#c4c4c4', on ? C.pink : C.chip, on) + 1
  }
  softHelp(s, [
    ['←→', 'choose'],
    ['↵', 'confirm'],
    ['ctrl-c', 'quit'],
  ])
  return s.g
}

// ─── D · Dashboard: panes, numbered titles, meters, history ───────────────

export const DASH = {
  bg: '#111111',
  fg: '#e2e2e2',
  dim: '#8a8a8a',
  edge: '#3a3a3a',
  green: '#79c98b',
  orange: '#f2994a',
  violet: '#a68ce0',
  band: '#122c33',
}

export function pane(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  n: string,
  title: string,
  colour: string,
): void {
  s.box(x, y, w, h, 'round', DASH.edge)
  s.seq(x + 2, y, [
    [n, DASH.dim],
    [title, colour, undefined, true],
  ])
}
export function dashModes(s: Screen): void {
  const D = DASH
  pane(s, 0, 0, 17, 25, '¹', 'modes', CYAN)
  MODES.forEach((m, i) => {
    if (i === 0) {
      s.fill(1, 2, 15, 1, D.band)
      s.seq(1, 2, [
        ['▌', CYAN, D.band],
        [`${i + 1} ${m}`, CYAN, D.band, true],
      ])
    } else
      s.seq(2, 2 + i, [
        [`${i + 1} `, D.dim],
        [m, D.fg],
      ])
  })
  s.seq(2, 22, [
    ['/ ', D.dim],
    ['menu', D.fg],
  ])
}
export const dashKeys = (s: Screen, parts: [string, string][]) => {
  let x = 1
  for (const [k, l] of parts)
    x =
      s.seq(x, 25, [
        [` ${k}`, CYAN, undefined, true],
        [` ${l} `, DASH.dim],
      ]) + 1
  s.right(79, 25, [
    ['ctrl-c', CYAN, undefined, true],
    [' quit ', DASH.dim],
  ])
}
export function dashHome(): Grid {
  const D = DASH
  const s = new Screen(D.bg, D.fg)
  dashModes(s)
  pane(s, 17, 0, 41, 16, '²', 'drop', CYAN)
  s.center(
    5,
    [
      ['↓ ', CYAN],
      ['Drop a file here', D.fg, undefined, true],
    ],
    17,
    41,
  )
  s.center(7, [['Images · Video · Audio', D.dim]], 17, 41)
  s.center(8, [['Documents · Links', D.dim]], 17, 41)
  s.hline(18, 12, 39, '─', D.edge)
  s.seq(19, 13, [
    ['› ', CYAN, undefined, true],
    [PLACEHOLDER, D.dim],
  ])
  pane(s, 58, 0, 22, 16, '³', 'recent', D.violet)
  const recent: [string, string, string][] = [
    ['IMG_2041.webp', '−23%', '2m'],
    ['talk.txt', 'notes', '1h'],
    ['deck.pdf', '−61%', '1d'],
    ['logo.svg', 'png', '2d'],
    ['clip.mp4', '−48%', '3d'],
  ]
  recent.forEach(([n, d, t], i) => {
    s.put(60, 2 + i * 2, n, D.fg)
    s.seq(60, 3 + i * 2, [
      [d, d.startsWith('−') ? D.green : D.dim],
      ['  ' + t, '#5a5a5a'],
    ])
  })
  pane(s, 17, 16, 63, 9, '⁴', 'saved this week', D.green)
  const days = [
    2, 3, 5, 7, 6, 4, 2, 1, 3, 6, 8, 8, 7, 5, 3, 2, 4, 6, 7, 8, 8, 7, 5, 4, 3, 2, 2, 3, 5, 6, 8, 8,
    8, 7, 6, 4, 3, 2, 1, 2, 4, 5, 7, 8, 8, 6, 4, 3, 2,
  ]
  days.forEach((v, i) => {
    const colour = grad(['#2f5a38', D.green], v / 8)
    s.put(19 + i, 21, ' ▁▂▃▄▅▆▇█'[Math.min(8, v * 2)] as string, colour)
    s.put(19 + i, 20, ' ▁▂▃▄▅▆▇█'[Math.max(0, v * 2 - 8)] as string, colour)
  })
  s.right(78, 18, [
    ['41.2 MB', D.fg, undefined, true],
    [' · 23 files', D.dim],
  ])
  s.put(19, 22, 'mon        tue        wed        thu        fri', '#5a5a5a')
  dashKeys(s, [
    ['tab', 'formats'],
    ['1–6', 'mode'],
    ['↵', 'open'],
  ])
  return s.g
}
export function dashFile(s: Screen, y0: number): void {
  const D = DASH
  pane(s, 58, 0, 22, 25, '³', 'file', D.violet)
  s.photo(60, 2, 18, 7)
  s.put(60, 10, FILE, D.fg, undefined, true)
  const rows: [string, string][] = [
    ['kind', 'JPEG'],
    ['size', '3.2 MB'],
    ['pixels', '4032 × 3024'],
    ['colour', 'sRGB 8-bit'],
  ]
  rows.forEach(([k, v], i) =>
    s.seq(60, y0 + i, [
      [k.padEnd(7), D.dim],
      [v, D.fg],
    ]),
  )
}
export function dashPick(): Grid {
  const D = DASH
  const s = new Screen(D.bg, D.fg)
  dashModes(s)
  pane(s, 17, 0, 41, 25, '²', 'convert to', CYAN)
  s.seq(19, 2, [
    ['format'.padEnd(8), D.dim],
    ['size'.padStart(8), D.dim],
    ['  change', D.dim],
  ])
  const est: [string, string, number][] = [
    ['PNG', '13.5 MB', 4.28],
    ['WebP', '2.4 MB', 0.77],
    ['AVIF', '1.1 MB', 0.34],
    ['GIF', '4.1 MB', 1.28],
    ['TIFF', '34.9 MB', 10.9],
    ['PDF', '3.3 MB', 1.03],
  ]
  est.forEach(([f, sz, k], i) => {
    const y = 4 + i * 2
    const on = i === SEL
    if (on) s.fill(18, y, 39, 1, D.band)
    const bg = on ? D.band : undefined
    if (on) s.put(18, y, '▌', CYAN, bg)
    s.put(19, y, f.padEnd(8), on ? CYAN : D.fg, bg, on)
    s.put(27, y, sz.padStart(8), D.fg, bg)
    const pct = Math.round((k - 1) * 100)
    const colour = pct < 0 ? D.green : D.orange
    s.put(37, y, `${pct < 0 ? '−' : '+'}${Math.abs(pct)}%`.padStart(6), colour, bg)
    const n = Math.max(1, Math.min(12, Math.round(k * 6)))
    for (let c = 0; c < 12; c++) s.put(44 + c, y, '■', c < n ? colour : '#2a2a2a', bg)
  })
  s.put(19, 17, 'today = ■■■■■■', D.dim)
  dashFile(s, 12)
  dashKeys(s, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
    ['esc', 'remove file'],
  ])
  return s.g
}
export function dashDone(): Grid {
  const D = DASH
  const s = new Screen(D.bg, D.fg)
  dashModes(s)
  pane(s, 17, 0, 41, 25, '²', 'done', D.green)
  s.seq(19, 2, [
    ['✓ ', D.green, undefined, true],
    ['IMG_2041.webp', D.fg, undefined, true],
  ])
  s.put(21, 3, '~/Converted', D.dim)
  s.put(19, 6, 'was', D.dim)
  for (let c = 0; c < 24; c++) s.put(24 + c, 6, '■', '#4a4a4a')
  s.put(50, 6, '3.2 MB', D.dim)
  s.put(19, 8, 'now', D.dim)
  for (let c = 0; c < 18; c++) s.put(24 + c, 8, '■', D.green)
  s.put(50, 8, '2.4 MB', D.fg, undefined, true)
  s.seq(24, 10, [
    ['−23%', D.green, undefined, true],
    ['  727 KB saved', D.dim],
  ])
  s.hline(18, 13, 39, '─', D.edge)
  const acts: [string, string][] = [
    ['↵', 'Home'],
    ['o', 'open'],
    ['f', 'finder'],
    ['p', 'save as preset'],
    ['e', 'continue editing'],
  ]
  acts.forEach(([k, l], i) => {
    const y = 15 + i
    if (i === 0) {
      s.fill(18, y, 39, 1, D.band)
      s.seq(18, y, [
        ['▌', CYAN, D.band],
        [k.padEnd(3), CYAN, D.band, true],
        [l, CYAN, D.band, true],
      ])
    } else
      s.seq(19, y, [
        [k.padEnd(3), CYAN],
        [l, D.fg],
      ])
  })
  pane(s, 58, 0, 22, 25, '³', 'recent', D.violet)
  const recent: [string, string, string][] = [
    ['IMG_2041.webp', '−23%', 'now'],
    ['talk.txt', 'notes', '1h'],
    ['deck.pdf', '−61%', '1d'],
    ['logo.svg', 'png', '2d'],
    ['clip.mp4', '−48%', '3d'],
  ]
  recent.forEach(([n, d, t], i) => {
    const on = i === 0
    if (on) s.fill(59, 2, 20, 2, '#1d1d1d')
    s.put(60, 2 + i * 2, n, on ? D.green : D.fg, undefined, on)
    s.seq(60, 3 + i * 2, [
      [d, d.startsWith('−') ? D.green : D.dim],
      ['  ' + t, '#5a5a5a'],
    ])
  })
  dashKeys(s, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
  ])
  return s.g
}

// ─── E · Editorial: no boxes, a label column, rules, one red ──────────────

export const ED = { bg: '#1a1a1a', fg: '#efefef', dim: '#a3a3a3', faint: '#454545', red: '#ff5a4a' }
export function edHead(s: Screen, right: Part[]): void {
  s.put(4, 1, 'FORGE', ED.fg, undefined, true)
  s.right(76, 1, right)
  s.hline(4, 2, 72, '━', ED.fg)
}
export function edKeys(s: Screen, left: Part[], right: Part[]): void {
  s.hline(4, 24, 72, '━', ED.fg)
  s.seq(4, 25, left)
  s.right(76, 25, right)
}
export const label = (s: Screen, y: number, t: string) => s.put(4, y, t, ED.dim)
export function edHome(): Grid {
  const E = ED
  const s = new Screen(E.bg, E.fg)
  edHead(s, [['v0.7.0', E.dim]])
  label(s, 4, 'MODE')
  let x = 18
  MODES.forEach((m, i) => {
    x = s.put(x, 4, m, i === 0 ? E.red : E.dim, undefined, i === 0) + 3
  })
  s.hline(4, 6, 72, '─', E.faint)
  label(s, 8, 'FILE')
  s.put(18, 8, 'Drop a file here', E.fg, undefined, true)
  s.put(18, 9, KINDS, E.dim)
  s.seq(18, 11, [['›', E.red, undefined, true], [' '], [PLACEHOLDER, E.dim]])
  s.hline(18, 12, 58, '─', E.faint)
  s.hline(4, 14, 72, '─', E.faint)
  label(s, 16, 'MENU')
  s.seq(18, 16, [
    ['/help', E.fg],
    ['   /theme', E.fg],
    ['   /update', E.fg],
    ['   /extensions', E.fg],
    ['   /about', E.fg],
  ])
  edKeys(
    s,
    [],
    [
      ['tab', E.fg],
      [' supported formats · ', E.dim],
      ['1–6 ←→', E.fg],
      [' mode · ', E.dim],
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}
export function edPick(): Grid {
  const E = ED
  const s = new Screen(E.bg, E.fg)
  edHead(s, [
    ['convert', E.red, undefined, true],
    ['  1 of 3', E.dim],
  ])
  label(s, 4, 'FILE')
  s.put(18, 4, FILE, E.fg, undefined, true)
  s.put(18, 5, FACTS, E.dim)
  s.hline(4, 7, 72, '─', E.faint)
  label(s, 9, 'CONVERT TO')
  TARGETS.forEach((t, i) => {
    const y = 9 + i
    if (i === SEL) {
      s.put(16, y, '→', E.red, undefined, true)
      s.put(18, y, t, E.red, undefined, true)
      s.seq(30, y, [
        ['2.4 MB', E.fg],
        ['     −23%', E.red, undefined, true],
      ])
    } else s.put(18, y, t, E.fg)
  })
  s.hline(4, 16, 72, '─', E.faint)
  label(s, 18, 'THEN')
  s.seq(18, 18, [
    ['Quality', E.dim],
    ['  →  ', E.faint],
    ['Save as', E.dim],
    ['  →  ', E.faint],
    ['Done', E.dim],
  ])
  edKeys(
    s,
    [
      ['↑↓', E.fg],
      [' choose   ', E.dim],
      ['↵', E.fg],
      [' confirm', E.dim],
    ],
    [
      ['esc', E.fg],
      [' remove file · ', E.dim],
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}
export function edDone(): Grid {
  const E = ED
  const s = new Screen(E.bg, E.fg)
  edHead(s, [
    ['convert', E.red, undefined, true],
    ['  done', E.dim],
  ])
  label(s, 4, 'SAVED')
  s.put(18, 4, 'IMG_2041.webp', E.fg, undefined, true)
  s.put(18, 5, '~/Converted', E.dim)
  s.hline(4, 7, 72, '─', E.faint)
  label(s, 9, 'SIZE')
  s.seq(18, 9, [
    ['3.2 MB', E.dim],
    ['  →  ', E.faint],
    ['2.4 MB', E.fg, undefined, true],
    ['     −23%', E.red, undefined, true],
  ])
  s.put(18, 10, '727 KB saved', E.dim)
  s.hline(4, 12, 72, '─', E.faint)
  label(s, 14, 'NEXT')
  const acts: [string, string][] = [
    ['↵', 'Home'],
    ['o', 'open'],
    ['f', 'finder'],
    ['p', 'save as preset'],
    ['e', 'continue editing'],
  ]
  acts.forEach(([k, l], i) => {
    const on = i === 0
    if (on) s.put(16, 14, '→', E.red, undefined, true)
    s.seq(18, 14 + i, [
      [k.padEnd(3), on ? E.red : E.fg, undefined, on],
      [l, on ? E.red : E.dim, undefined, on],
    ])
  })
  edKeys(
    s,
    [
      ['↑↓', E.fg],
      [' choose   ', E.dim],
      ['↵', E.fg],
      [' confirm', E.dim],
    ],
    [
      ['ctrl-c', E.fg],
      [' quit', E.dim],
    ],
  )
  return s.g
}

// ─── F · Palette: one floating panel, everything is a list ────────────────

export const PAL = {
  bg: '#0f0f0f',
  panel: '#232323',
  field: '#2c2c2c',
  row: '#343434',
  fg: '#ececec',
  dim: '#959595',
  faint: '#3a3a3a',
  cap: '#3d3d3d',
}
export const MODE_COLOURS = [CYAN, '#79c98b', '#e8796d', '#e5a23c', '#ff6b6b', '#a68ce0']
export function palPanel(s: Screen, y: number, h: number): void {
  s.fill(10, y, 60, h, PAL.panel)
  s.fill(12, y + h, 60, 1, '#0a0a0a')
  s.fill(70, y + 1, 2, h, '#0a0a0a')
}
export function palRow(
  s: Screen,
  y: number,
  on: boolean,
  left: Part[],
  key?: string,
  right?: Part[],
): void {
  const bg = on ? PAL.row : PAL.panel
  s.fill(11, y, 58, 1, bg)
  if (on) s.put(11, y, '▌', CYAN, bg)
  s.seq(
    13,
    y,
    left.map(([t, fg, , b]) => [t, fg, bg, b] as Part),
  )
  let end = 67
  if (key) end = s.put(67 - len(key) - 1, y, ` ${key} `, PAL.fg, PAL.cap) - len(key) - 3
  if (right)
    s.right(
      end,
      y,
      right.map(([t, fg, , b]) => [t, fg, bg, b] as Part),
    )
}
export const palKeys = (s: Screen, right: Part[]) => s.right(76, 25, right)
export function palHome(): Grid {
  const P = PAL
  const s = new Screen(P.bg, P.fg)
  palPanel(s, 3, 19)
  s.fill(10, 4, 60, 1, P.panel)
  s.seq(13, 4, [
    ['› ', CYAN, P.panel, true],
    ['Drop a file, or ', P.fg, P.panel],
    [PLACEHOLDER, P.dim, P.panel],
  ])
  s.hline(10, 5, 60, '─', P.faint, P.panel)
  s.put(13, 7, 'Modes', P.dim, P.panel)
  MODES.forEach((m, i) =>
    palRow(
      s,
      8 + i,
      i === 0,
      [
        ['●', MODE_COLOURS[i]],
        ['  ' + m, P.fg, undefined, i === 0],
      ],
      String(i + 1),
    ),
  )
  s.put(13, 15, 'Menu', P.dim, P.panel)
  palRow(s, 16, false, [
    ['/', P.dim],
    ['  help', P.fg],
  ])
  palRow(s, 17, false, [
    ['/', P.dim],
    ['  theme', P.fg],
  ])
  palRow(s, 18, false, [
    ['/', P.dim],
    ['  update', P.fg],
  ])
  s.fill(10, 20, 60, 2, '#1c1c1c')
  s.seq(13, 20, [
    ['forge', P.fg, '#1c1c1c', true],
    [' v0.7.0', P.dim, '#1c1c1c'],
  ])
  s.right(67, 20, [
    ['tab', P.fg, '#1c1c1c'],
    [' supported formats', P.dim, '#1c1c1c'],
  ])
  palKeys(s, [
    ['↑↓', P.fg],
    [' choose · ', P.dim],
    ['↵', P.fg],
    [' open · ', P.dim],
    ['ctrl-c', P.fg],
    [' quit', P.dim],
  ])
  return s.g
}
export function palPick(): Grid {
  const P = PAL
  const s = new Screen(P.bg, P.fg)
  palPanel(s, 3, 19)
  s.seq(13, 4, [
    [` ${FILE} `, P.fg, P.cap],
    [' › ', P.dim, P.panel],
    ['Convert to', P.fg, P.panel, true],
    [' ', P.panel, CYAN],
  ])
  s.hline(10, 5, 60, '─', P.faint, P.panel)
  s.put(13, 7, 'Formats', P.dim, P.panel)
  TARGETS.forEach((t, i) =>
    palRow(
      s,
      8 + i,
      i === SEL,
      [[t, P.fg, undefined, i === SEL]],
      undefined,
      i === SEL
        ? [
            ['2.4 MB', P.fg],
            ['  −23%', '#79c98b'],
          ]
        : undefined,
    ),
  )
  s.put(13, 15, 'File', P.dim, P.panel)
  s.put(13, 16, FACTS, P.fg, P.panel)
  s.fill(10, 20, 60, 2, '#1c1c1c')
  s.seq(13, 20, [
    ['forge', P.fg, '#1c1c1c', true],
    [' › convert', P.dim, '#1c1c1c'],
  ])
  s.right(67, 20, [['type to filter', P.dim, '#1c1c1c']])
  palKeys(s, [
    ['↑↓', P.fg],
    [' choose · ', P.dim],
    ['↵', P.fg],
    [' confirm · ', P.dim],
    ['esc', P.fg],
    [' remove file · ', P.dim],
    ['ctrl-c', P.fg],
    [' quit', P.dim],
  ])
  return s.g
}
export function palDone(): Grid {
  const P = PAL
  const s = new Screen(P.bg, P.fg)
  palPanel(s, 3, 19)
  s.seq(13, 4, [
    ['✓ ', '#79c98b', P.panel, true],
    ['IMG_2041.webp', P.fg, P.panel, true],
  ])
  s.right(67, 4, [
    ['3.2 → ', P.dim, P.panel],
    ['2.4 MB', P.fg, P.panel, true],
    ['  −23%', '#79c98b', P.panel, true],
  ])
  s.put(15, 5, '~/Converted', P.dim, P.panel)
  s.hline(10, 6, 60, '─', P.faint, P.panel)
  s.put(13, 8, 'Next', P.dim, P.panel)
  const acts: [string, string][] = [
    ['Home', '↵'],
    ['Open', 'o'],
    ['Show in Finder', 'f'],
    ['Save as preset', 'p'],
    ['Continue editing', 'e'],
  ]
  acts.forEach(([l, k], i) => palRow(s, 9 + i, i === 0, [[l, P.fg, undefined, i === 0]], k))
  s.fill(10, 20, 60, 2, '#1c1c1c')
  s.seq(13, 20, [
    ['forge', P.fg, '#1c1c1c', true],
    [' › convert › done', P.dim, '#1c1c1c'],
  ])
  palKeys(s, [
    ['↑↓', P.fg],
    [' choose · ', P.dim],
    ['↵', P.fg],
    [' confirm · ', P.dim],
    ['ctrl-c', P.fg],
    [' quit', P.dim],
  ])
  return s.g
}

// ─── G · Phosphor: one amber, three strengths, caps and brackets ──────────

export const PH = { bg: '#0e0b05', hi: '#ffc23d', mid: '#d18f12', dim: '#7d5605', faint: '#3d2a06' }
export function phHead(s: Screen, right: string): void {
  s.seq(4, 1, [
    ['FORGE', PH.hi, undefined, true],
    [' v0.7.0', PH.dim],
  ])
  s.right(76, 1, [[right, PH.mid]])
  s.hline(4, 2, 72, '═', PH.dim)
}
export function phKeys(s: Screen, keys: [string, string][], right: [string, string][]): void {
  s.hline(4, 24, 72, '═', PH.dim)
  const part = ([k, l]: [string, string]): Part[] => [
    ['[', PH.dim],
    [k, PH.hi, undefined, true],
    [']', PH.dim],
    [l + '  ', PH.mid],
  ]
  s.seq(4, 25, keys.flatMap(part))
  s.right(
    76,
    25,
    right.flatMap(part).map((p, i, a) => (i === a.length - 1 ? [p[0].trimEnd(), p[1]] : p) as Part),
  )
}
export function phHome(): Grid {
  const P = PH
  const s = new Screen(P.bg, P.hi)
  phHead(s, '● READY')
  let x = 4
  MODES.forEach((m, i) => {
    const t = ` ${i + 1} ${m.toUpperCase()} `
    x = (i === 0 ? s.put(x, 4, t, P.bg, P.hi, true) : s.put(x, 4, t, P.mid)) + 1
  })
  s.box(4, 7, 72, 9, 'ascii', P.dim)
  s.center(10, [['DROP A FILE HERE', P.hi, undefined, true]])
  s.center(12, [['IMAGES / VIDEO / AUDIO / DOCUMENTS / LINKS', P.dim]])
  s.seq(4, 19, [
    ['> ', P.hi, undefined, true],
    [' ', undefined, P.hi],
    [' '],
    ['SEARCH OR ENTER A FILE PATH', P.faint],
  ])
  phKeys(
    s,
    [
      ['TAB', 'FORMATS'],
      ['1-6', 'MODE'],
      ['/', 'MENU'],
    ],
    [['^C', 'QUIT']],
  )
  return s.g
}
export function phPick(): Grid {
  const P = PH
  const s = new Screen(P.bg, P.hi)
  phHead(s, 'CONVERT · FORMAT')
  s.seq(4, 4, [
    ['SOURCE   ', P.dim],
    [FILE, P.hi, undefined, true],
  ])
  s.put(13, 5, 'JPEG  4032X3024  3.2MB', P.mid)
  s.put(4, 8, 'SELECT TARGET:', P.mid)
  TARGETS.forEach((t, i) => {
    const y = 10 + i
    if (i === SEL) {
      s.fill(4, y, 72, 1, P.hi)
      s.put(4, y, `> ${t.toUpperCase()} `.padEnd(52, '.') + ' 2.4MB   -23%', P.bg, P.hi, true)
    } else s.put(6, y, t.toUpperCase(), P.mid)
  })
  s.seq(4, 18, [['EST. SIZE  [', P.dim]])
  s.put(16, 18, '▓'.repeat(31), P.hi)
  s.put(47, 18, '░'.repeat(9), P.faint)
  s.seq(56, 18, [[']  77%', P.dim]])
  phKeys(
    s,
    [
      ['↑↓', 'CHOOSE'],
      ['RET', 'CONFIRM'],
      ['ESC', 'REMOVE FILE'],
    ],
    [['^C', 'QUIT']],
  )
  return s.g
}
export function phDone(): Grid {
  const P = PH
  const s = new Screen(P.bg, P.hi)
  phHead(s, 'CONVERT · DONE')
  s.seq(4, 4, [
    ['[ OK ]', P.bg, P.hi, true],
    ['  IMG_2041.webp WRITTEN', P.hi, undefined, true],
  ])
  s.seq(4, 6, [
    ['DEST     ', P.dim],
    ['~/Converted', P.mid],
  ])
  s.seq(4, 9, [
    ['BEFORE   ', P.dim],
    ['3.2MB  ', P.mid],
  ])
  s.put(20, 9, '▓'.repeat(40), P.dim)
  s.seq(4, 10, [
    ['AFTER    ', P.dim],
    ['2.4MB  ', P.hi, undefined, true],
  ])
  s.put(20, 10, '▓'.repeat(31), P.hi)
  s.seq(4, 12, [
    ['DELTA    ', P.dim],
    ['-727KB  (-23%)', P.hi, undefined, true],
  ])
  let x = 4
  for (const [k, l, on] of [
    ['RET', 'HOME', true],
    ['O', 'OPEN', false],
    ['F', 'FINDER', false],
    ['P', 'SAVE PRESET', false],
    ['E', 'KEEP EDITING', false],
  ] as const) {
    x = on
      ? s.put(x, 17, ` <${k}> ${l} `, P.bg, P.hi, true) + 2
      : s.seq(x, 17, [
          ['<', P.dim],
          [k, P.hi, undefined, true],
          ['>', P.dim],
          [` ${l}`, P.mid],
        ]) + 3
  }
  phKeys(
    s,
    [
      ['←→', 'CHOOSE'],
      ['RET', 'CONFIRM'],
    ],
    [['^C', 'QUIT']],
  )
  return s.g
}

// ─── H · Poster: one huge word says where you are ─────────────────────────

export const PO = { bg: '#151515', fg: '#ececec', dim: '#9a9a9a', faint: '#3a3a3a' }
export function poTop(s: Screen, crumb: Part[]): void {
  s.seq(4, 1, [['forge', PO.fg, undefined, true], ...crumb])
}
export function poKeys(s: Screen, left: Part[], right: Part[]): void {
  s.hline(4, 24, 72, '─', PO.faint)
  s.seq(4, 25, left)
  s.right(76, 25, right)
}
export function poHome(): Grid {
  const P = PO
  const s = new Screen(P.bg, P.fg)
  s.put(4, 1, 'forge', P.fg, undefined, true)
  let x = 14
  MODES.forEach((m, i) => {
    x = s.put(x, 1, m, i === 0 ? CYAN : P.dim, undefined, i === 0) + 3
  })
  s.right(76, 1, [['/ menu', P.dim]])
  s.big(4, 5, 'DROP', 2, 1, (i) => grad([CYAN, '#a68ce0'], i / 3))
  s.put(4, 14, 'a file here', P.fg, undefined, true)
  s.put(4, 15, KINDS, P.dim)
  s.seq(4, 20, [
    ['› ', CYAN, undefined, true],
    [PLACEHOLDER, P.dim],
  ])
  s.right(76, 20, [['v0.7.0', P.faint]])
  poKeys(
    s,
    [],
    [
      ['tab', P.fg],
      [' supported formats · ', P.dim],
      ['1–6 ←→', P.fg],
      [' mode · ', P.dim],
      ['ctrl-c', P.fg],
      [' quit', P.dim],
    ],
  )
  return s.g
}
export function poPick(): Grid {
  const P = PO
  const s = new Screen(P.bg, P.fg)
  poTop(s, [
    ['  convert  ', CYAN],
    [FILE, P.dim],
  ])
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.seq(4, 5 + i * 2, [
      [on ? '❯ ' : '  ', CYAN, undefined, true],
      [t, on ? P.fg : P.dim, undefined, on],
    ])
  })
  s.big(24, 6, 'WEBP', 2, 1, CYAN)
  s.seq(24, 15, [
    ['2.4 MB', P.fg, undefined, true],
    ['   23% smaller', P.dim],
  ])
  s.put(24, 16, `from ${FACTS}`, P.faint)
  poKeys(
    s,
    [
      ['↑↓', P.fg],
      [' choose   ', P.dim],
      ['↵', P.fg],
      [' confirm', P.dim],
    ],
    [
      ['esc', P.fg],
      [' remove file · ', P.dim],
      ['ctrl-c', P.fg],
      [' quit', P.dim],
    ],
  )
  return s.g
}
export function poDone(): Grid {
  const P = PO
  const s = new Screen(P.bg, P.fg)
  poTop(s, [
    ['  convert  ', CYAN],
    ['done', P.dim],
  ])
  s.big(4, 5, '-23%', 2, 1, (i) => grad(['#79c98b', CYAN], i / 3))
  s.seq(4, 14, [
    ['✓ ', '#79c98b', undefined, true],
    ['IMG_2041.webp', P.fg, undefined, true],
    ['   3.2 MB → 2.4 MB · ~/Converted', P.dim],
  ])
  let x = 4
  for (const [k, l] of [
    ['o', 'open'],
    ['f', 'finder'],
    ['p', 'save as preset'],
    ['e', 'continue editing'],
  ] as const)
    x = s.seq(x, 19, [
      [k, CYAN, undefined, true],
      [` ${l}   `, P.dim],
    ])
  s.right(76, 19, [[' ↵ Home ', '#151515', CYAN, true]])
  poKeys(
    s,
    [
      ['←→', P.fg],
      [' choose   ', P.dim],
      ['↵', P.fg],
      [' confirm', P.dim],
    ],
    [
      ['ctrl-c', P.fg],
      [' quit', P.dim],
    ],
  )
  return s.g
}

// ─── Drawing ──────────────────────────────────────────────────────────────

export const BOX = /[─│╭╮╰╯┌┐└┘═║╔╗╚╝━┃┏┓┗┛]/
export const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
export function gridHtml(rows: Grid, baseFg: string): string {
  const kind = (c: Cell) =>
    c.ch === '╱'
      ? 'h'
      : c.ch === '▀'
        ? 'u'
        : c.ch === '▄'
          ? 'l'
          : c.ch === '█'
            ? 'f'
            : BOX.test(c.ch)
              ? 'x'
              : 't'
  const key = (c: Cell) => `${kind(c)}|${c.fg ?? ''}|${c.bg ?? ''}|${c.b ? 1 : 0}`
  return rows
    .map((cells) => {
      let out = ''
      let i = 0
      while (i < cells.length) {
        const first = cells[i] as Cell
        let j = i
        while (j < cells.length && key(cells[j] as Cell) === key(first)) j++
        const n = j - i
        const fg = first.fg || baseFg
        const st = [`width:${n}ch`, `color:${fg}`]
        if (first.b) st.push('font-weight:700')
        const k = kind(first)
        const layer =
          k === 'h'
            ? `linear-gradient(to bottom right, transparent calc(50% - .7px), ${fg} calc(50% - .7px), ${fg} calc(50% + .7px), transparent calc(50% + .7px)) 0 0 / 1ch 100%`
            : k === 'u'
              ? `linear-gradient(to bottom, ${fg} 50%, transparent 50%)`
              : k === 'l'
                ? `linear-gradient(to top, ${fg} 50%, transparent 50%)`
                : k === 'f'
                  ? `linear-gradient(${fg}, ${fg})`
                  : ''
        if (layer) st.push(`background:${layer}${first.bg ? ` ${first.bg}` : ''}`)
        else if (first.bg) st.push(`background:${first.bg}`)
        const text =
          k === 't' || k === 'x'
            ? cells
                .slice(i, j)
                .map((c) => c.ch)
                .join('')
            : ' '.repeat(n)
        out += `<span${k === 'x' ? ' class="bx"' : ''} style="${st.join(';')}">${escHtml(text)}</span>`
        i = j
      }
      return `<div class="r">${out}</div>`
    })
    .join('')
}
export const term = (g: Grid, bg: string, fg: string) =>
  `<div class="t" style="background:${bg}">${gridHtml(g, fg)}</div>`
export const flow = (bg: string, fg: string, screens: [string, Grid][]) =>
  `<div class="flow">${screens
    .map(
      ([cap, g], i) =>
        `${i ? '<div class="arrow">→</div>' : ''}<figure><figcaption>${cap}</figcaption>${term(g, bg, fg)}</figure>`,
    )
    .join('')}</div>`
export const STEPS = ['1 · Home', '2 · Pick a format', '3 · Done']
export const three = (bg: string, fg: string, a: Grid, b: Grid, c: Grid) =>
  flow(bg, fg, [
    [STEPS[0] as string, a],
    [STEPS[1] as string, b],
    [STEPS[2] as string, c],
  ])

// Today's real screens, captured from the app.
export const FRAMES = '/tmp/forge-readme/frames.json'
if (!existsSync(FRAMES))
  throw new Error('Run scripts/readme-assets-capture.tsx first (today’s frames).')
export const frames = JSON.parse(readFileSync(FRAMES, 'utf8')) as Record<
  string,
  { ch: string; fg: string | null; bg: string | null; b: boolean }[][]
>
export const today = (k: string): Grid =>
  (frames[k] ?? [])
    .slice(0, H)
    .map((r) => r.map((c) => ({ ch: c.ch, fg: c.fg ?? undefined, bg: c.bg ?? undefined, b: c.b })))

export const concepts: PageConcept[] = [
  {
    tab: 'Today',
    id: 'T0',
    name: 'Today (for comparison)',
    idea: 'The real app as it is now: hatched FORGE band, a colour for each mode, dotted drop zone, boxed file card.',
    html: three(
      '#1e1e1e',
      '#e7e7e7',
      today('home.convert'),
      today('convert.format'),
      today('convert.step3'),
    ),
  },
  {
    tab: 'A · Ember',
    id: 'A',
    name: 'Ember',
    idea: 'One colour for the whole app: metal at forging heat (red → orange → pale gold). Modes lose their colours; the heat marks only what is active or new. Before/after sizes are drawn as bars, the new one glowing.',
    html: three(EMBER.bg, EMBER.fg, emberHome(), emberPick(), emberDone()),
  },
  {
    tab: 'B · Windows',
    id: 'B',
    name: 'Windows',
    idea: 'The classic text-mode desktop: a menu bar with the modes, a framed window on a dotted desktop, and each choice as a light dialog with buttons and drop shadows. Familiar from old DOS tools and Turbo Vision. Risk: ▄▀ button shadows can show seams in Apple Terminal.',
    html: three(WIN.desk, WIN.fg, winHome(), winPick(), winDone()),
  },
  {
    tab: 'C · Soft',
    id: 'C',
    name: 'Soft',
    idea: 'Pills and rounded borders in one calm centre column, pastel pink and violet, lots of air. Help is one quiet line of “key label • key label”. Close to the Charm tools’ look.',
    html: three(SOFT.bg, SOFT.fg, softHome(), softPick(), softDone()),
  },
  {
    tab: 'D · Dashboard',
    id: 'D',
    name: 'Dashboard',
    idea: 'Everything on one screen in numbered panes, like btop: modes always visible on the left, the file and its picture on the right, size meters for every format, and a recent list. New ideas inside: recent files, a weekly “saved” graph, and estimates for every format (today only the selected one).',
    html: three(DASH.bg, DASH.fg, dashHome(), dashPick(), dashDone()),
  },
  {
    tab: 'E · Editorial',
    id: 'E',
    name: 'Editorial',
    idea: 'Like a printed spec sheet: no boxes, no fills, no hatching. A label column on the left, thick and thin rules, and one red for what is active. Hierarchy comes from bold, dim and space only.',
    html: three(ED.bg, ED.fg, edHome(), edPick(), edDone()),
  },
  {
    tab: 'F · Palette',
    id: 'F',
    name: 'Palette',
    idea: 'The app is one floating panel, like a launcher (Raycast, Spotlight). Every screen is a field on top and a list below, with keys in caps on the right. On Done the next actions are list rows too.',
    html: three(PAL.bg, PAL.fg, palHome(), palPick(), palDone()),
  },
  {
    tab: 'G · Phosphor',
    id: 'G',
    name: 'Phosphor',
    idea: 'An old amber monitor: one colour at three strengths, labels in capitals, [KEY] brackets, a selected row in reverse, ▓░ bars. File names keep their real case.',
    html: three(PH.bg, PH.hi, phHome(), phPick(), phDone()),
  },
  {
    tab: 'H · Poster',
    id: 'H',
    name: 'Poster',
    idea: 'One huge word in pixel letters says where you are: DROP on Home, the format you are on while you pick, the saving on Done. Everything else stays small and quiet. The pixels are filled cells, so no seams in any terminal.',
    html: three(PO.bg, PO.fg, poHome(), poPick(), poDone()),
  },
]

export const style = `<style>
  main { max-width:none !important; padding-left:32px !important; padding-right:32px !important; }
  .concept { flex-direction:column; gap:18px !important; }
  .side { max-width:1100px !important; display:grid; grid-template-columns: minmax(0,1fr) 300px; gap:8px 32px; align-items:start; }
  .side .vt, .side .idea { grid-column:1; } .side .idea { margin:0 !important; }
  .side .verdicts { grid-column:2; grid-row:1 / span 3; } .side .why { grid-column:1; margin-top:0 !important; }
  .flow { display:flex; flex-wrap:wrap; gap:14px; align-items:center; }
  .flow figure { margin:0; } .flow figcaption { font:600 13px -apple-system, sans-serif; color:#8f94a1; margin:0 0 6px 2px; }
  .arrow { color:#4a4f5a; font-size:22px; padding-top:20px; }
  .t { padding:12px 14px !important; }
  .r, .r > span { height:16px !important; line-height:16px !important; }
  .r > span.bx { transform:scaleY(1.32); }
</style>`

export const html = feedbackPage({
  page: 'reimagine-2026-12',
  title: 'Forge re-imagined · 2026-12',
  heading: 'Forge, re-imagined: eight looks',
  lede: 'Each tab shows the same three moments: Home → pick a format → Done, at 80 × 26, the same file (IMG_2041.jpg to WebP). Only the look changes; the steps, keys and words are today’s, except where a tab says it adds something. “Today” is the real app for comparison. Rate each one; the next round mixes the ones you like.',
  before: style,
  concepts,
})
// Round 2 (scripts/reimagine-mockup-r2.ts) imports this file's drawing; only running it writes the page.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync('mockups/reimagine-2026-12.html', html)
  console.log('mockups/reimagine-2026-12.html')
}
