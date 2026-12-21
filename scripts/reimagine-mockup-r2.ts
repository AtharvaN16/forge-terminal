/**
 * Re-imagining Forge's look, round 2 (2026-12-21): the round-1 looks the user
 * liked (A Ember, B Windows, E Editorial) and found interesting (F Palette,
 * G Phosphor) come back badged, plus seven new retro looks, each led by one
 * reference. Same three moments, same file, same words as round 1.
 *
 *   npx tsx scripts/reimagine-mockup-r2.ts → mockups/reimagine-2026-12-round2.html
 */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { feedbackPage, type PageConcept } from './feedback-page.js'
import {
  FACTS,
  FILE,
  type Grid,
  grad,
  KINDS,
  len,
  MODES,
  type Part,
  PLACEHOLDER,
  concepts as round1,
  Screen,
  SEL,
  style,
  TARGETS,
  three,
  W,
} from './reimagine-mockup.js'

export const MODE_TITLES = ['Convert', 'Compress', 'PDF', 'Edit', 'Transcribe', 'Colour']
export const ACTIONS: [key: string, label: string][] = [
  ['↵', 'Home'],
  ['o', 'open'],
  ['f', 'finder'],
  ['p', 'save as preset'],
  ['e', 'continue editing'],
]
export const ESTIMATE: [string, string][] = [
  ['PNG', '13.5 MB'],
  ['WebP', '2.4 MB'],
  ['AVIF', '1.1 MB'],
  ['GIF', '4.1 MB'],
  ['TIFF', '34.9 MB'],
  ['PDF', '3.3 MB'],
]

/** IMG_2041.jpg's own gradient, as one luminance a cell (0 dark … 1 light). */
export function lum(u: number, v: number): number {
  const wave = Math.sin(u * 19) * 22 + Math.cos(v * 17) * 22
  const c = (n: number) => Math.max(0, Math.min(255, n))
  return (
    (0.3 * c(u * 200 + 30 + wave) + 0.59 * c(v * 160 + 50 + wave) + 0.11 * c(180 - u * 90 + wave)) /
    255
  )
}
/** The photo in one ink on paper, dithered with shade characters. */
export function dither(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  paper: string,
): void {
  const steps = [' ', '░', '▒', '▓', '█']
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const d = 1 - lum(c / (w - 1), r / (h - 1))
      const i = Math.max(0, Math.min(4, Math.round(d * 5 - 0.6)))
      s.put(x + c, y + r, steps[i] as string, ink, paper)
    }
}

// ─── I · Heat windows: B's desktop, A's single heat colour ────────────────

export const HW = {
  desk: '#121212',
  dot: '#1b1b1b',
  bar: '#232323',
  barFg: '#d4d4d4',
  win: '#1e1e1e',
  dialog: '#262626',
  edge: '#3c3c3c',
  fg: '#e9e9e9',
  dim: '#9a9a9a',
  heat: ['#ff3d1f', '#ff7a2e', '#ffb347', '#ffe0a3'],
  orange: '#ff7a2e',
  ink: '#141414',
  shadow: '#070707',
  field: '#131313',
  button: '#353535',
}
export function hwDesk(s: Screen, status: [string, string][]): void {
  s.fill(0, 1, W, 24, HW.desk, '░', HW.dot)
  s.fill(0, 0, W, 1, HW.bar)
  let x = s.seq(1, 0, [[' ◆ ', HW.orange, HW.bar, true]])
  MODE_TITLES.forEach((m, i) => {
    const on = i === 0
    const bg = on ? HW.orange : HW.bar
    x = s.seq(x, 0, [
      [' ', undefined, bg],
      [m[0] as string, on ? HW.ink : HW.orange, bg, true],
      [`${m.slice(1)} `, on ? HW.ink : HW.barFg, bg, on],
    ])
  })
  s.right(79, 0, [[' / Menu ', HW.barFg, HW.bar]])
  s.fill(0, 25, W, 1, HW.bar)
  let k = 1
  for (const [key, l] of status)
    k = s.seq(k, 25, [
      [` ${key}`, HW.orange, HW.bar, true],
      [` ${l} `, HW.barFg, HW.bar],
    ])
}
export function hwWindow(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  active: boolean,
  bg = HW.win,
): void {
  s.box(x, y, w, h, 'single', HW.edge, bg)
  for (let i = 0; i < w; i++)
    s.fill(
      x + i,
      y,
      1,
      1,
      active ? grad(['#5a2612', '#33201a', '#262626'], i / (w - 1)) : '#202020',
    )
  s.put(x + 2, y, title, active ? '#ffd6b8' : '#5f5f5f', undefined, true)
  s.put(x + w - 3, y, '×', active ? HW.barFg : '#4a4a4a')
  s.fill(x + w, y + 1, 2, h, HW.shadow)
  s.fill(x + 2, y + h, w, 1, HW.shadow)
}
export const hwButton = (s: Screen, x: number, y: number, label: string, on: boolean) =>
  s.put(x, y, ` ${label} `, on ? HW.ink : HW.fg, on ? HW.orange : HW.button, on) + 2
export function hwHome(): Grid {
  const s = new Screen(HW.desk, HW.fg)
  hwDesk(s, [
    ['Tab', 'Formats'],
    ['1–6', 'Mode'],
    ['↵', 'Open'],
    ['Ctrl-C', 'Quit'],
  ])
  hwWindow(s, 3, 2, 74, 20, 'Convert', true)
  s.center(
    8,
    [
      ['↓  ', HW.orange],
      ['Drop a file here', HW.fg, undefined, true],
    ],
    3,
    74,
  )
  s.center(10, [[KINDS, HW.dim]], 3, 74)
  s.put(6, 15, 'File', HW.fg)
  s.fill(12, 15, 50, 1, HW.field)
  s.seq(12, 15, [
    [' › ', HW.orange, HW.field, true],
    [PLACEHOLDER, '#6a6a6a', HW.field],
  ])
  hwButton(s, 65, 15, 'Open', true)
  s.put(68, 20, 'v0.7.0', '#4a4a4a')
  return s.g
}
export function hwBars(s: Screen, x: number, y: number, w: number): void {
  s.put(x, y, 'was', HW.dim)
  s.bar(x + 5, y, w, ['#3a3a3a'])
  s.put(x + 5 + w + 2, y, '3.2 MB', HW.dim)
  s.put(x, y + 1, 'now', HW.dim)
  s.bar(x + 5, y + 1, Math.round(w * 0.75), HW.heat, w)
  s.put(x + 5 + w + 2, y + 1, '2.4 MB', HW.fg, undefined, true)
}
export function hwPick(): Grid {
  const s = new Screen(HW.desk, HW.fg)
  hwDesk(s, [
    ['↑↓', 'Choose'],
    ['↵', 'Confirm'],
    ['Esc', 'Remove file'],
    ['Ctrl-C', 'Quit'],
  ])
  hwWindow(s, 3, 2, 74, 20, 'Convert', false)
  hwWindow(s, 11, 5, 58, 16, 'Convert to', true, HW.dialog)
  s.seq(14, 7, [
    [FILE, HW.fg, undefined, true],
    [`  ${FACTS}`, HW.dim],
  ])
  s.fill(14, 9, 24, 6, HW.field)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(14, 9 + i, ` ${t}`.padEnd(23), on ? HW.ink : HW.fg, on ? HW.orange : HW.field, on)
  })
  s.put(37, 9, '▲', HW.dim, '#303030')
  s.fill(37, 10, 1, 4, '#303030', '▒', '#444444')
  s.put(37, 10, '■', HW.dim, '#303030')
  s.put(37, 14, '▼', HW.dim, '#303030')
  s.put(41, 9, 'Estimate', HW.dim)
  s.seq(41, 10, [
    ['2.4 MB', HW.fg, undefined, true],
    ['  23% smaller', HW.orange],
  ])
  hwBars(s, 41, 12, 14)
  const x = hwButton(s, 44, 18, 'Convert', true)
  hwButton(s, x, 18, 'Cancel', false)
  return s.g
}
export function hwDone(): Grid {
  const s = new Screen(HW.desk, HW.fg)
  hwDesk(s, [
    ['←→', 'Choose'],
    ['↵', 'Confirm'],
    ['Ctrl-C', 'Quit'],
  ])
  hwWindow(s, 3, 2, 74, 20, 'Convert', false)
  hwWindow(s, 5, 5, 70, 15, 'Done', true, HW.dialog)
  s.seq(11, 7, [
    ['✓ ', HW.orange, undefined, true],
    ['IMG_2041.webp', HW.fg, undefined, true],
  ])
  s.put(13, 8, '~/Converted', HW.dim)
  hwBars(s, 13, 10, 36)
  s.put(18, 13, '727 KB saved · 23% smaller', HW.orange)
  let x = 8
  for (const [l, on] of [
    ['Open', false],
    ['Finder', false],
    ['Save as preset', false],
    ['Continue editing', false],
    ['↵ Home', true],
  ] as const)
    x = hwButton(s, x, 17, l, on)
  return s.g
}

// ─── J · System 1: one ink on paper, like an early Mac ────────────────────

export const MAC = {
  paper: '#ecebe6',
  ink: '#141414',
  desk: '#b9b7b0',
  deskDot: '#8e8c85',
  mid: '#6b6a64',
}
export function macDesk(s: Screen, keys: [string, string][]): void {
  s.fill(0, 0, W, 1, MAC.paper)
  let x = s.seq(1, 0, [[' ◆ ', MAC.ink, MAC.paper, true]])
  MODE_TITLES.forEach((m, i) => {
    x = s.put(x, 0, ` ${m} `, i === 0 ? MAC.paper : MAC.ink, i === 0 ? MAC.ink : MAC.paper, i === 0)
  })
  s.right(79, 0, [['Forge ', MAC.ink, MAC.paper, true]])
  s.fill(0, 1, W, 24, MAC.desk, '░', MAC.deskDot)
  s.fill(0, 25, W, 1, MAC.paper)
  let k = 2
  for (const [key, l] of keys)
    k = s.seq(k, 25, [
      [key, MAC.ink, MAC.paper, true],
      [` ${l}    `, MAC.mid, MAC.paper],
    ])
}
export function macWindow(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  active: boolean,
): void {
  s.box(x, y, w, h, 'single', MAC.ink, MAC.paper)
  s.put(x + 1, y, (active ? '═' : '─').repeat(w - 2), MAC.ink, MAC.paper)
  if (active) s.put(x + 2, y, ' □ ', MAC.ink, MAC.paper)
  s.center(y, [[` ${title} `, active ? MAC.ink : MAC.mid, MAC.paper, true]], x, w)
  s.put(x, y + 1, '├' + '─'.repeat(w - 2) + '┤', MAC.ink, MAC.paper)
  s.fill(x + w, y + 1, 1, h, MAC.ink)
  s.fill(x + 1, y + h, w, 1, MAC.ink)
}
export function macDialog(s: Screen, x: number, y: number, w: number, h: number): void {
  s.box(x, y, w, h, 'double', MAC.ink, MAC.paper)
  s.fill(x + w, y + 1, 1, h, MAC.ink)
  s.fill(x + 1, y + h, w, 1, MAC.ink)
}
export function macButton(
  s: Screen,
  x: number,
  y: number,
  label: string,
  isDefault: boolean,
): number {
  const w = len(label) + 4
  s.box(x, y, w, 3, isDefault ? 'double' : 'round', MAC.ink, MAC.paper)
  s.put(x + 2, y + 1, label, MAC.ink, MAC.paper, isDefault)
  return x + w + 1
}
export function macHome(): Grid {
  const s = new Screen(MAC.desk, MAC.ink)
  macDesk(s, [
    ['tab', 'formats'],
    ['1–6', 'mode'],
    ['↵', 'open'],
    ['ctrl-c', 'quit'],
  ])
  macWindow(s, 3, 2, 73, 20, 'Convert', true)
  s.center(8, [['Drop a file here', MAC.ink, MAC.paper, true]], 3, 73)
  s.center(10, [[KINDS, MAC.mid, MAC.paper]], 3, 73)
  s.box(6, 15, 52, 3, 'single', MAC.ink, MAC.paper)
  s.seq(8, 16, [
    ['› ', MAC.ink, MAC.paper, true],
    [PLACEHOLDER, MAC.mid, MAC.paper],
  ])
  macButton(s, 62, 15, 'Open', true)
  return s.g
}
export function macPick(): Grid {
  const s = new Screen(MAC.desk, MAC.ink)
  macDesk(s, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
    ['esc', 'remove file'],
    ['ctrl-c', 'quit'],
  ])
  macWindow(s, 3, 2, 73, 20, 'Convert', false)
  macDialog(s, 10, 4, 60, 19)
  dither(s, 13, 6, 16, 7, MAC.ink, MAC.paper)
  s.put(32, 6, FILE, MAC.ink, MAC.paper, true)
  s.put(32, 7, FACTS, MAC.mid, MAC.paper)
  s.put(32, 9, 'Convert to', MAC.ink, MAC.paper, true)
  s.box(32, 10, 22, 8, 'single', MAC.ink, MAC.paper)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(33, 11 + i, ` ${t}`.padEnd(19), on ? MAC.paper : MAC.ink, on ? MAC.ink : MAC.paper, on)
  })
  s.put(52, 11, '▲', MAC.ink, MAC.paper)
  s.fill(52, 12, 1, 4, MAC.paper, '░', MAC.mid)
  s.put(52, 16, '▼', MAC.ink, MAC.paper)
  s.put(13, 14, 'Estimate', MAC.mid, MAC.paper)
  s.put(13, 15, '2.4 MB', MAC.ink, MAC.paper, true)
  s.put(13, 16, '23% smaller', MAC.ink, MAC.paper)
  const x = macButton(s, 45, 19, 'Cancel', false)
  macButton(s, x, 19, 'Convert', true)
  return s.g
}
export function macDone(): Grid {
  const s = new Screen(MAC.desk, MAC.ink)
  macDesk(s, [
    ['←→', 'choose'],
    ['↵', 'confirm'],
    ['ctrl-c', 'quit'],
  ])
  macWindow(s, 3, 2, 73, 20, 'Convert', false)
  macDialog(s, 3, 5, 74, 16)
  dither(s, 8, 7, 16, 7, MAC.ink, MAC.paper)
  s.seq(27, 7, [
    ['✓ ', MAC.ink, MAC.paper, true],
    ['IMG_2041.webp', MAC.ink, MAC.paper, true],
  ])
  s.put(29, 8, '~/Converted', MAC.mid, MAC.paper)
  s.seq(29, 10, [
    ['Was  ', MAC.mid, MAC.paper],
    ['3.2 MB', MAC.ink, MAC.paper],
  ])
  s.seq(29, 11, [
    ['Now  ', MAC.mid, MAC.paper],
    ['2.4 MB', MAC.ink, MAC.paper, true],
    ['   727 KB saved · 23% smaller', MAC.ink, MAC.paper],
  ])
  let x = 6
  for (const l of ['Open', 'Finder', 'Save as preset', 'Continue editing'])
    x = macButton(s, x, 16, l, false)
  macButton(s, x, 16, 'Home', true)
  return s.g
}

// ─── K · Commander: two panels and a key bar, like Norton Commander ───────

export const NC = {
  bg: '#0f0f0f',
  panel: '#151515',
  edge: '#6f6f6f',
  fg: '#d8d8d8',
  dim: '#8a8a8a',
  head: '#ffc23d',
  amber: '#ffc23d',
  ink: '#111111',
  off: '#3a3a3a',
  keyBg: '#2c2c2c',
}
export type Entry = [name: string, size: string]
export const DESKTOP: Entry[] = [
  ['..', 'UP-DIR'],
  ['Screenshots/', 'DIR'],
  ['IMG_2039.jpg', '2.9 MB'],
  ['IMG_2040.jpg', '3.1 MB'],
  ['IMG_2041.jpg', '3.2 MB'],
  ['logo.svg', '14 KB'],
  ['notes.m4a', '8.4 MB'],
  ['report.pdf', '1.2 MB'],
]
export const CONVERTED: Entry[] = [
  ['..', 'UP-DIR'],
  ['deck.pdf', '1.1 MB'],
  ['IMG_2041.webp', '2.4 MB'],
  ['talk.txt', '9 KB'],
]
export function ncTop(s: Screen): void {
  s.fill(0, 0, W, 1, '#1d1d1d')
  let x = 1
  MODES.forEach((m, i) => {
    x = s.put(x, 0, ` ${m} `, i === 0 ? NC.ink : NC.fg, i === 0 ? NC.amber : '#1d1d1d', i === 0) + 1
  })
  s.right(79, 0, [[' / menu ', NC.fg, '#1d1d1d']])
}
export function ncPanel(s: Screen, x: number, title: string, active: boolean): void {
  s.box(x, 1, 40, 23, 'double', active ? NC.fg : NC.edge, NC.panel)
  s.center(1, [[` ${title} `, active ? NC.ink : NC.fg, active ? NC.amber : NC.panel, true]], x, 40)
  s.put(x, 19, '╟' + '─'.repeat(38) + '╢', NC.edge, NC.panel)
}
export function ncFiles(
  s: Screen,
  x: number,
  files: Entry[],
  cursor: number,
  focused: boolean,
  info: string,
): void {
  s.put(x + 2, 2, 'Name', NC.head, NC.panel, true)
  s.right(x + 38, 2, [['Size', NC.head, NC.panel, true]])
  for (let r = 2; r < 19; r++) s.put(x + 28, r, '│', NC.edge, NC.panel)
  files.forEach(([n, sz], i) => {
    const y = 3 + i
    const on = i === cursor
    const bg = on ? (focused ? NC.amber : NC.off) : NC.panel
    const fg = on && focused ? NC.ink : n.endsWith('/') || n === '..' ? '#ffffff' : NC.fg
    s.fill(x + 1, y, 38, 1, bg)
    s.put(x + 2, y, n, fg, bg, n.endsWith('/') || on)
    s.put(x + 28, y, '│', on ? fg : NC.edge, bg)
    s.right(x + 38, y, [[sz, fg, bg]])
  })
  s.put(x + 2, 20, info, NC.fg, NC.panel)
}
export function ncKeys(s: Screen, keys: [string, string][]): void {
  let x = 0
  for (const [k, l] of keys) {
    x = s.put(x, 25, k, NC.fg, NC.bg, true)
    x = s.put(x, 25, ` ${l}`.padEnd(11), NC.fg, NC.keyBg) + 1
  }
}
export const ncPrompt = (s: Screen, dir: string) =>
  s.seq(0, 24, [
    [dir, NC.dim],
    ['› ', NC.amber, undefined, true],
    [' ', undefined, NC.fg],
  ])
export function ncHome(): Grid {
  const s = new Screen(NC.bg, NC.fg)
  ncTop(s)
  ncPanel(s, 0, '~/Desktop', true)
  ncFiles(s, 0, DESKTOP, 4, true, 'IMG_2041.jpg  4032×3024  3.2 MB')
  ncPanel(s, 40, 'Drop', false)
  s.center(
    8,
    [
      ['↓ ', NC.amber],
      ['Drop a file here', NC.fg, NC.panel, true],
    ],
    40,
    40,
  )
  s.center(10, [['Images · Video · Audio', NC.dim, NC.panel]], 40, 40)
  s.center(11, [['Documents · Links', NC.dim, NC.panel]], 40, 40)
  ncPrompt(s, '~/Desktop')
  ncKeys(s, [
    ['1–6', 'Mode'],
    ['Tab', 'Formats'],
    ['↵', 'Open'],
    ['/', 'Menu'],
    ['^C', 'Quit'],
  ])
  return s.g
}
export function ncPick(): Grid {
  const s = new Screen(NC.bg, NC.fg)
  ncTop(s)
  ncPanel(s, 0, '~/Desktop', false)
  ncFiles(s, 0, DESKTOP, 4, false, 'IMG_2041.jpg  4032×3024  3.2 MB')
  ncPanel(s, 40, 'Convert to', true)
  ncFiles(
    s,
    40,
    ESTIMATE.map(([f, sz], i) => [f, i === SEL ? sz : ''] as Entry),
    SEL,
    true,
    'WebP  2.4 MB  23% smaller',
  )
  s.put(42, 2, 'Format', NC.head, NC.panel, true)
  ncPrompt(s, '~/Desktop')
  ncKeys(s, [
    ['↑↓', 'Choose'],
    ['↵', 'Confirm'],
    ['Esc', 'Remove'],
    ['^C', 'Quit'],
  ])
  return s.g
}
export function ncDone(): Grid {
  const s = new Screen(NC.bg, NC.fg)
  ncTop(s)
  ncPanel(s, 0, '~/Converted', false)
  ncFiles(s, 0, CONVERTED, 2, false, 'IMG_2041.webp  4032×3024  2.4 MB')
  ncPanel(s, 40, 'Done', true)
  s.seq(42, 3, [
    ['✓ ', NC.amber, NC.panel, true],
    ['IMG_2041.webp', '#ffffff', NC.panel, true],
  ])
  s.seq(44, 5, [
    ['was  ', NC.dim, NC.panel],
    ['3.2 MB', NC.fg, NC.panel],
  ])
  s.seq(44, 6, [
    ['now  ', NC.dim, NC.panel],
    ['2.4 MB', '#ffffff', NC.panel, true],
    ['  −23%', NC.amber, NC.panel, true],
  ])
  s.put(44, 7, '727 KB saved', NC.dim, NC.panel)
  ACTIONS.forEach(([k, l], i) => {
    const y = 10 + i
    const on = i === 0
    const bg = on ? NC.amber : NC.panel
    s.fill(41, y, 38, 1, bg)
    s.seq(43, y, [
      [k.padEnd(3), on ? NC.ink : NC.amber, bg, true],
      [l, on ? NC.ink : NC.fg, bg, on],
    ])
  })
  ncPrompt(s, '~/Converted')
  ncKeys(s, [
    ['←→', 'Choose'],
    ['↵', 'Confirm'],
    ['^C', 'Quit'],
  ])
  return s.g
}

// ─── L · Device: a screen above six keys, like a synthesizer ──────────────

export const DV = {
  bg: '#0b0b0b',
  key: '#1f1f1f',
  keyFg: '#cfcfcf',
  label: '#7c7c7c',
  white: '#f2f2f2',
  orange: '#ff5b00',
  screen: '#000000',
  tick: '#2e2e2e',
  ink: '#0b0b0b',
}
export function dvTop(s: Screen): void {
  s.put(4, 1, 'FORGE', DV.white, undefined, true)
  s.right(76, 1, [
    ['● ', DV.orange],
    ['0.7.0', DV.label],
  ])
}
export function dvScreen(s: Screen, topLeft: string, topRight: string): void {
  s.fill(4, 3, 72, 11, DV.screen)
  s.put(6, 3, topLeft, DV.orange, DV.screen, true)
  s.right(74, 3, [[topRight, DV.label, DV.screen]])
  for (let i = 0; i < 68; i++) s.put(6 + i, 13, i % 10 === 0 ? '┴' : '─', DV.tick, DV.screen)
}
export function dvKeys(
  s: Screen,
  keys: [top: string, line1: string, line2?: string][],
  lit: number,
): void {
  keys.forEach(([top, l1, l2], i) => {
    const x = 4 + i * 12
    const on = i === lit
    const bg = on ? DV.orange : DV.key
    s.fill(x, 15, 11, 4, bg)
    s.put(x + 1, 15, top, on ? DV.ink : DV.white, bg, true)
    s.put(x + 1, 17, l1, on ? DV.ink : DV.keyFg, bg)
    if (l2) s.put(x + 1, 18, l2, on ? DV.ink : DV.keyFg, bg)
  })
}
export const dvBottom = (s: Screen, right: Part[]) => {
  s.hline(4, 24, 72, '─', '#262626')
  s.right(76, 25, right)
}
export function dvHome(): Grid {
  const s = new Screen(DV.bg, DV.white)
  dvTop(s)
  dvScreen(s, 'CONVERT', 'IN')
  s.center(
    7,
    [
      ['↓ ', DV.orange],
      ['Drop a file here', DV.white, DV.screen, true],
    ],
    4,
    72,
  )
  s.center(9, [[KINDS, DV.label, DV.screen]], 4, 72)
  dvKeys(
    s,
    MODES.map((m, i) => [String(i + 1), m] as [string, string]),
    0,
  )
  s.put(4, 21, 'PATH', DV.label)
  s.fill(10, 21, 66, 1, '#151515')
  s.seq(11, 21, [
    ['› ', DV.orange, '#151515', true],
    [PLACEHOLDER, DV.label, '#151515'],
  ])
  dvBottom(s, [
    ['tab', DV.white],
    [' supported formats · ', DV.label],
    ['1–6 ←→', DV.white],
    [' mode · ', DV.label],
    ['ctrl-c', DV.white],
    [' quit', DV.label],
  ])
  return s.g
}
export function dvPick(): Grid {
  const s = new Screen(DV.bg, DV.white)
  dvTop(s)
  dvScreen(s, 'CONVERT TO', FILE)
  s.big(7, 5, 'WEBP', 2, 1, DV.white)
  s.put(58, 6, '2.4 MB', DV.white, DV.screen, true)
  s.put(58, 7, '−23%', DV.orange, DV.screen, true)
  s.put(58, 9, 'was 3.2 MB', DV.label, DV.screen)
  dvKeys(
    s,
    TARGETS.map((t, i) => [String(i + 1), t] as [string, string]),
    SEL,
  )
  dvBottom(s, [
    ['↑↓', DV.white],
    [' choose · ', DV.label],
    ['↵', DV.white],
    [' confirm · ', DV.label],
    ['esc', DV.white],
    [' remove file · ', DV.label],
    ['ctrl-c', DV.white],
    [' quit', DV.label],
  ])
  return s.g
}
export function dvDone(): Grid {
  const s = new Screen(DV.bg, DV.white)
  dvTop(s)
  dvScreen(s, 'DONE', '~/Converted')
  s.big(7, 5, '-23%', 2, 1, DV.orange)
  s.put(58, 6, 'IMG_2041.webp', DV.white, DV.screen, true)
  s.put(58, 7, '2.4 MB', DV.white, DV.screen)
  s.put(58, 9, 'was 3.2 MB', DV.label, DV.screen)
  dvKeys(
    s,
    [
      ['↵', 'Home'],
      ['o', 'open'],
      ['f', 'finder'],
      ['p', 'save as', 'preset'],
      ['e', 'continue', 'editing'],
      [' ', ''],
    ],
    0,
  )
  dvBottom(s, [
    ['←→', DV.white],
    [' choose · ', DV.label],
    ['↵', DV.white],
    [' confirm · ', DV.label],
    ['ctrl-c', DV.white],
    [' quit', DV.label],
  ])
  return s.g
}

// ─── M · Amber spec: E's layout in G's one amber ──────────────────────────

export const AM = { bg: '#0e0b05', hi: '#ffc23d', mid: '#d18f12', dim: '#8a5f08', faint: '#3d2a06' }
export function amHead(s: Screen, right: Part[]): void {
  s.seq(4, 1, [['FORGE', AM.hi, undefined, true]])
  s.right(76, 1, right)
  s.hline(4, 2, 72, '═', AM.mid)
}
export function amKeys(s: Screen, keys: [string, string][], right: [string, string][]): void {
  s.hline(4, 24, 72, '═', AM.mid)
  const part = ([k, l]: [string, string]): Part[] => [
    ['[', AM.dim],
    [k, AM.hi, undefined, true],
    [']', AM.dim],
    [` ${l}  `, AM.mid],
  ]
  s.seq(4, 25, keys.flatMap(part))
  s.right(
    76,
    25,
    right.flatMap(part).map((p, i, a) => (i === a.length - 1 ? [p[0].trimEnd(), p[1]] : p) as Part),
  )
}
export const amLabel = (s: Screen, y: number, t: string) => s.put(4, y, t, AM.dim)
export function amHome(): Grid {
  const s = new Screen(AM.bg, AM.hi)
  amHead(s, [['v0.7.0', AM.dim]])
  amLabel(s, 4, 'MODE')
  let x = 18
  MODES.forEach((m, i) => {
    x = (i === 0 ? s.put(x, 4, ` ${m} `, AM.bg, AM.hi, true) : s.put(x + 1, 4, m, AM.mid) + 1) + 1
  })
  s.hline(4, 6, 72, '─', AM.faint)
  amLabel(s, 8, 'FILE')
  s.put(18, 8, 'Drop a file here', AM.hi, undefined, true)
  s.put(18, 9, KINDS, AM.mid)
  s.seq(18, 11, [
    ['> ', AM.hi, undefined, true],
    [' ', undefined, AM.hi],
    [' '],
    [PLACEHOLDER, AM.dim],
  ])
  s.hline(18, 12, 58, '─', AM.faint)
  s.hline(4, 14, 72, '─', AM.faint)
  amLabel(s, 16, 'MENU')
  s.put(18, 16, '/help   /theme   /update   /extensions   /about', AM.mid)
  amKeys(
    s,
    [
      ['TAB', 'formats'],
      ['1-6', 'mode'],
    ],
    [['^C', 'quit']],
  )
  return s.g
}
export function amPick(): Grid {
  const s = new Screen(AM.bg, AM.hi)
  amHead(s, [
    ['CONVERT', AM.hi, undefined, true],
    ['  1 OF 3', AM.dim],
  ])
  amLabel(s, 4, 'FILE')
  s.put(18, 4, FILE, AM.hi, undefined, true)
  s.put(18, 5, FACTS, AM.mid)
  s.hline(4, 7, 72, '─', AM.faint)
  amLabel(s, 9, 'CONVERT TO')
  TARGETS.forEach((t, i) => {
    const y = 9 + i
    if (i === SEL) {
      s.fill(17, y, 59, 1, AM.hi)
      s.put(18, y, t, AM.bg, AM.hi, true)
      s.put(30, y, '2.4 MB     −23%', AM.bg, AM.hi, true)
    } else s.put(18, y, t, AM.mid)
  })
  s.hline(4, 16, 72, '─', AM.faint)
  amLabel(s, 18, 'THEN')
  s.seq(18, 18, [
    ['Quality', AM.mid],
    ['  →  ', AM.dim],
    ['Save as', AM.mid],
    ['  →  ', AM.dim],
    ['Done', AM.mid],
  ])
  amKeys(
    s,
    [
      ['↑↓', 'choose'],
      ['RET', 'confirm'],
      ['ESC', 'remove file'],
    ],
    [['^C', 'quit']],
  )
  return s.g
}
export function amDone(): Grid {
  const s = new Screen(AM.bg, AM.hi)
  amHead(s, [
    ['CONVERT', AM.hi, undefined, true],
    ['  DONE', AM.dim],
  ])
  amLabel(s, 4, 'SAVED')
  s.put(18, 4, 'IMG_2041.webp', AM.hi, undefined, true)
  s.put(18, 5, '~/Converted', AM.mid)
  s.hline(4, 7, 72, '─', AM.faint)
  amLabel(s, 9, 'SIZE')
  s.put(18, 9, '3.2 MB', AM.mid)
  s.put(28, 9, '▓'.repeat(40), AM.dim)
  s.put(18, 10, '2.4 MB', AM.hi, undefined, true)
  s.put(28, 10, '▓'.repeat(30), AM.hi)
  s.put(18, 11, '−23% · 727 KB saved', AM.hi)
  s.hline(4, 13, 72, '─', AM.faint)
  amLabel(s, 15, 'NEXT')
  ACTIONS.forEach(([k, l], i) => {
    const y = 15 + i
    if (i === 0) {
      s.fill(17, y, 22, 1, AM.hi)
      s.put(18, y, `${k.padEnd(3)}${l}`, AM.bg, AM.hi, true)
    } else
      s.seq(18, y, [
        [k.padEnd(3), AM.hi, undefined, true],
        [l, AM.mid],
      ])
  })
  amKeys(
    s,
    [
      ['↑↓', 'choose'],
      ['RET', 'confirm'],
    ],
    [['^C', 'quit']],
  )
  return s.g
}

// ─── N · Bins: a calm corporate terminal, after Severance ─────────────────

export const BN = {
  bg: '#050606',
  teal: '#8fe3dc',
  bright: '#e3fffb',
  dim: '#4d7d79',
  faint: '#173230',
  ink: '#050606',
}
export function bnDigits(
  s: Screen,
  y0: number,
  y1: number,
  holes: [number, number, number, number][],
): void {
  let seed = 41
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let y = y0; y <= y1; y++)
    for (let x = 6; x < 74; x += 3) {
      const d = String(Math.floor(rnd() * 10))
      const inHole = holes.some(
        ([hx, hy, hw, hh]) => x >= hx && x < hx + hw && y >= hy && y < hy + hh,
      )
      if (!inHole) s.put(x, y, d, rnd() > 0.93 ? BN.dim : BN.faint)
    }
}
export function bnHeader(s: Screen, left: Part[], right: Part[]): void {
  s.box(2, 1, 76, 3, 'round', BN.teal)
  s.seq(5, 2, left)
  s.right(75, 2, right)
}
export function bnBins(s: Screen, labels: string[], lit: number): void {
  labels.forEach((m, i) => {
    const x = 4 + i * 12
    const on = i === lit
    s.box(x, 18, 11, 3, 'single', on ? BN.teal : BN.dim)
    s.put(x + 4, 19, String(i + 1).padStart(2, '0'), on ? BN.bright : BN.dim, undefined, on)
    s.put(x, 21, ` ${m}`.padEnd(11), on ? BN.ink : BN.dim, on ? BN.teal : BN.faint, on)
  })
}
export const bnKeys = (s: Screen, right: Part[]) => s.right(76, 25, right)
export function bnHome(): Grid {
  const s = new Screen(BN.bg, BN.teal)
  bnHeader(
    s,
    [['Convert', BN.bright, undefined, true]],
    [
      ['forge  ', BN.teal],
      ['v0.7.0', BN.dim],
    ],
  )
  bnDigits(s, 5, 16, [[10, 9, 60, 5]])
  s.center(10, [['Drop a file here', BN.bright, undefined, true]])
  s.center(12, [[KINDS, BN.teal]])
  bnBins(s, MODES, 0)
  s.seq(4, 23, [
    ['› ', BN.teal, undefined, true],
    [PLACEHOLDER, BN.dim],
  ])
  bnKeys(s, [
    ['tab', BN.teal],
    [' supported formats · ', BN.dim],
    ['1–6 ←→', BN.teal],
    [' mode · ', BN.dim],
    ['ctrl-c', BN.teal],
    [' quit', BN.dim],
  ])
  return s.g
}
export function bnPick(): Grid {
  const s = new Screen(BN.bg, BN.teal)
  bnHeader(
    s,
    [
      [FILE, BN.bright, undefined, true],
      ['   ' + FACTS, BN.dim],
    ],
    [['Convert to', BN.teal]],
  )
  bnDigits(s, 5, 16, [[24, 5, 33, 13]])
  TARGETS.forEach((t, i) => {
    const y = 5 + i * 2
    if (i === SEL) {
      s.box(26, y - 1, 29, 3, 'round', BN.teal)
      s.put(28, y, t, BN.bright, undefined, true)
      s.right(53, y, [['2.4 MB  −23%', BN.teal]])
    } else s.put(28, y, t, BN.dim)
  })
  bnBins(s, MODES, 0)
  bnKeys(s, [
    ['↑↓', BN.teal],
    [' choose · ', BN.dim],
    ['↵', BN.teal],
    [' confirm · ', BN.dim],
    ['esc', BN.teal],
    [' remove file · ', BN.dim],
    ['ctrl-c', BN.teal],
    [' quit', BN.dim],
  ])
  return s.g
}
export function bnDone(): Grid {
  const s = new Screen(BN.bg, BN.teal)
  bnHeader(
    s,
    [
      ['IMG_2041.webp', BN.bright, undefined, true],
      ['   ~/Converted', BN.dim],
    ],
    [['100%', BN.bright, undefined, true]],
  )
  bnDigits(s, 5, 16, [
    [14, 5, 52, 13],
    [6, 15, 68, 2],
  ])
  s.big(17, 6, '-23%', 2, 1, BN.teal)
  s.center(14, [['3.2 MB → 2.4 MB · 727 KB saved', BN.teal]])
  let x = 8
  ACTIONS.forEach(([k, l], i) => {
    x =
      i === 0
        ? s.put(x, 16, ` ${k} ${l} `, BN.ink, BN.teal, true) + 2
        : s.seq(x, 16, [
            [k, BN.bright, undefined, true],
            [` ${l}`, BN.dim],
          ]) + 2
  })
  bnBins(s, MODES, 0)
  bnKeys(s, [
    ['←→', BN.teal],
    [' choose · ', BN.dim],
    ['↵', BN.teal],
    [' confirm · ', BN.dim],
    ['ctrl-c', BN.teal],
    [' quit', BN.dim],
  ])
  return s.g
}

// ─── O · Teletext: pages, numbers and four coloured keys ──────────────────

export const TT = {
  bg: '#000000',
  white: '#f0f0f0',
  yellow: '#ffe14d',
  cyan: '#55dde0',
  green: '#64d86b',
  red: '#ff5d55',
  magenta: '#e47ce6',
  band: '#b3261e',
  bandCyan: '#1f8f94',
  bandGreen: '#2e8b3a',
  ink: '#000000',
}
export function ttHeader(s: Screen, page: string): void {
  s.seq(1, 0, [
    [page, TT.white],
    ['  FORGE ', TT.yellow, undefined, true],
    [page.slice(1, 4), TT.white],
    ['  Mon 21 Dec', TT.white],
  ])
  s.right(79, 0, [
    ['15:04', TT.yellow],
    ['/27', TT.white],
  ])
}
export function ttBand(s: Screen, colour: string, title: string, right: string): void {
  s.fill(0, 2, W, 3, colour)
  s.put(3, 3, title, TT.white, colour, true)
  s.right(77, 3, [[right, TT.yellow, colour, true]])
}
export function leader(
  s: Screen,
  y: number,
  left: string,
  right: string,
  fgL: string,
  fgR: string,
  mark = false,
): void {
  if (mark) s.put(1, y, '►', TT.green, undefined, true)
  s.put(3, y, left, fgL, undefined, mark)
  const end = 76 - len(right)
  s.put(3 + len(left) + 1, y, '.'.repeat(Math.max(0, end - (3 + len(left) + 2))), '#2f6f72')
  s.put(end, y, right, fgR, undefined, mark)
}
export function ttFastext(s: Screen, items: [string, string, string][]): void {
  items.forEach(([k, l, colour], i) =>
    s.seq(1 + i * 20, 25, [
      [k, TT.white],
      [` ${l}`, colour, undefined, true],
    ]),
  )
}
export function ttHome(): Grid {
  const s = new Screen(TT.bg, TT.white)
  ttHeader(s, 'P101')
  ttBand(s, TT.band, 'CONVERT', '101')
  s.put(3, 6, 'Drop a file here', TT.white, undefined, true)
  s.put(3, 7, KINDS, TT.cyan)
  s.put(3, 9, 'INDEX', TT.yellow, undefined, true)
  MODE_TITLES.forEach((m, i) =>
    leader(s, 10 + i, m, String(101 + i), i === 0 ? TT.green : TT.white, TT.yellow, i === 0),
  )
  leader(s, 16, 'Menu', '100', TT.white, TT.yellow)
  s.put(3, 19, 'Path or page', TT.green)
  s.seq(17, 19, [
    ['› ', TT.yellow, undefined, true],
    [PLACEHOLDER, '#8a8a8a'],
  ])
  s.fill(0, 22, W, 1, TT.bg)
  for (let i = 0; i < W; i += 2)
    s.put(i, 22, '▀', [TT.red, TT.yellow, TT.green, TT.cyan][(i / 2) % 4] as string)
  ttFastext(s, [
    ['tab', 'Formats', TT.red],
    ['1–6', 'Mode', TT.green],
    ['/', 'Menu', TT.yellow],
    ['ctrl-c', 'Quit', TT.cyan],
  ])
  return s.g
}
export function ttPick(): Grid {
  const s = new Screen(TT.bg, TT.white)
  ttHeader(s, 'P101')
  ttBand(s, TT.bandCyan, 'CONVERT TO', '101/2')
  s.put(3, 6, FILE, TT.white, undefined, true)
  s.put(3, 7, FACTS, TT.green)
  ESTIMATE.forEach(([f, sz], i) =>
    leader(
      s,
      9 + i,
      f,
      i === SEL ? `${sz}  −23%` : '',
      i === SEL ? TT.yellow : TT.white,
      TT.yellow,
      i === SEL,
    ),
  )
  s.put(3, 17, 'Then', TT.cyan)
  s.put(9, 17, 'Quality  ›  Save as  ›  Done', TT.white)
  ttFastext(s, [
    ['↑↓', 'Choose', TT.red],
    ['↵', 'Confirm', TT.green],
    ['esc', 'Remove file', TT.yellow],
    ['ctrl-c', 'Quit', TT.cyan],
  ])
  return s.g
}
export function ttDone(): Grid {
  const s = new Screen(TT.bg, TT.white)
  ttHeader(s, 'P101')
  ttBand(s, TT.bandGreen, 'DONE', '101/4')
  s.seq(3, 6, [
    ['✓ ', TT.green, undefined, true],
    ['IMG_2041.webp', TT.white, undefined, true],
  ])
  s.put(5, 7, '~/Converted', TT.cyan)
  s.seq(3, 9, [
    ['Was ', TT.cyan],
    ['3.2 MB', TT.white],
    ['    Now ', TT.cyan],
    ['2.4 MB', TT.white, undefined, true],
    ['    Saved ', TT.cyan],
    ['727 KB · 23% smaller', TT.yellow, undefined, true],
  ])
  ACTIONS.forEach(([k, l], i) =>
    leader(
      s,
      12 + i,
      l[0]?.toUpperCase() + l.slice(1),
      k,
      i === 0 ? TT.yellow : TT.white,
      TT.yellow,
      i === 0,
    ),
  )
  ttFastext(s, [
    ['←→', 'Choose', TT.red],
    ['↵', 'Confirm', TT.green],
    ['', '', TT.yellow],
    ['ctrl-c', 'Quit', TT.cyan],
  ])
  return s.g
}

// ─── The page ─────────────────────────────────────────────────────────────

export const carried = (id: string, earlier: 'like' | 'potential'): PageConcept => {
  const c = round1.find((x) => x.id === id)
  if (!c) throw new Error(`round 1 has no ${id}`)
  return { ...c, earlier, tab: `${c.tab} ${earlier === 'like' ? '♥' : '◇'}` }
}
export const today = round1.find((x) => x.id === 'T0') as PageConcept

export const concepts: PageConcept[] = [
  today,
  carried('A', 'like'),
  carried('B', 'like'),
  carried('E', 'like'),
  carried('F', 'potential'),
  carried('G', 'potential'),
  {
    tab: 'I · Heat windows',
    id: 'I',
    name: 'Heat windows',
    idea: 'B’s desktop and dialogs, but in A’s one heat colour on near-black. Active title bars glow warm, the selected row and the main button are orange, and the size bars glow. Shadows are filled cells, so no seams in Apple Terminal. Reference: Teenage Engineering’s one-accent rule on a Turbo Vision layout.',
    html: three(HW.desk, HW.fg, hwHome(), hwPick(), hwDone()),
  },
  {
    tab: 'J · System 1',
    id: 'J',
    name: 'System 1',
    idea: 'An early Mac in one ink on paper: a striped title bar with a close box, a dithered desktop, black drop shadows, the default button in a double border, and the photo itself drawn in dithered shades. The app paints its own light canvas. Reference: Playdate, Return of the Obra Dinn, system.css.',
    html: three(MAC.desk, MAC.ink, macHome(), macPick(), macDone()),
  },
  {
    tab: 'K · Commander',
    id: 'K',
    name: 'Commander',
    idea: 'Two panels and a key bar, like Norton Commander and Midnight Commander. The left panel is the folder you are in, so you can pick a file with ↑↓ instead of typing a path; the right panel is the task. On Done the left panel moves to the output folder with the new file on the cursor. New idea inside: a folder browser.',
    html: three(NC.bg, NC.fg, ncHome(), ncPick(), ncDone()),
  },
  {
    tab: 'L · Device',
    id: 'L',
    name: 'Device',
    idea: 'A black screen above six hardware keys, like a synthesizer. The same six keys change job: modes on Home, formats while you pick, actions on Done. One orange marks the lit key. New idea inside: 1–6 also pick a format. Reference: Teenage Engineering OP-1 and EP-133.',
    html: three(DV.bg, DV.white, dvHome(), dvPick(), dvDone()),
  },
  {
    tab: 'M · Amber spec',
    id: 'M',
    name: 'Amber spec',
    idea: 'E’s spec-sheet layout drawn in G’s single amber: label column, double rules, [KEY] brackets, the selected row in reverse, ▓ bars for size. Structure from Editorial, mood from Phosphor.',
    html: three(AM.bg, AM.hi, amHome(), amPick(), amDone()),
  },
  {
    tab: 'N · Bins',
    id: 'N',
    name: 'Bins',
    idea: 'A calm retro office terminal: a rounded header with the file and its progress, a quiet field of digits behind everything, and the six modes as numbered bins along the bottom. Pale teal on black. Reference: the Macrodata Refinement screens in Severance (no Lumon marks used).',
    html: three(BN.bg, BN.teal, bnHome(), bnPick(), bnDone()),
  },
  {
    tab: 'O · Teletext',
    id: 'O',
    name: 'Teletext',
    idea: 'Broadcast teletext pages: a page header with the time, a coloured title band, an index with dotted leaders and page numbers, and four coloured keys at the bottom. Modes are pages 101–106. Reference: BBC Ceefax.',
    html: three(TT.bg, TT.white, ttHome(), ttPick(), ttDone()),
  },
]

export const html = feedbackPage({
  page: 'reimagine-2026-12-round2',
  title: 'Forge re-imagined · round 2',
  heading: 'Forge, re-imagined: round 2',
  lede: 'Your round-1 picks come back first: ♥ Ember, Windows and Editorial (liked), ◇ Palette and Phosphor (potential). Then seven new retro looks (I–O), each led by one reference. Same three moments as before: Home → pick a format → Done, the same file, today’s words and keys unless a tab says it adds something. “Today” is the real app.',
  before: style,
  concepts,
})
// Round 3 imports this file's concepts; only running it writes the page.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync('mockups/reimagine-2026-12-round2.html', html)
  console.log('mockups/reimagine-2026-12-round2.html')
}
