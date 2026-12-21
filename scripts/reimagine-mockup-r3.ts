/**
 * Re-imagining Forge's look, round 3 (2026-12-21). Round 2's verdicts:
 * liked B Windows, G Phosphor, I Heat windows, J System 1, M Amber spec;
 * potential A Ember, E Editorial, F Palette, K Commander, O Teletext;
 * L Device hated, N Bins disliked (both dropped). No more broad concepts,
 * so the new looks cross the liked ones: window chrome × one colour.
 *
 *   npx tsx scripts/reimagine-mockup-r3.ts → mockups/reimagine-2026-12-round3.html
 */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { feedbackPage, type PageConcept } from './feedback-page.js'
import {
  FACTS,
  FILE,
  flow,
  type Grid,
  KINDS,
  len,
  PLACEHOLDER,
  concepts as round1,
  Screen,
  SEL,
  style,
  TARGETS,
  three,
  W,
} from './reimagine-mockup.js'
import { ACTIONS, lum, MODE_TITLES, concepts as round2 } from './reimagine-mockup-r2.js'

// ─── Window kit: B / I's desktop, any palette, plain or editorial inside ──

interface WinPalette {
  desk: string
  deskDot: string
  bar: string
  barFg: string
  hot: string
  win: string
  dialog: string
  edge: string
  fg: string
  dim: string
  faint: string
  accent: string
  accentFg: string
  title: string[]
  titleFg: string
  titleOff: string
  titleOffFg: string
  shadow: string
  field: string
  ph: string
  button: string
  buttonFg: string
  was: string
  now: string[]
  scroll: string
  scrollFg: string
}
const gradAt = (stops: string[], k: number) => {
  if (stops.length === 1) return stops[0] as string
  const t = Math.max(0, Math.min(1, k)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(t))
  const a = stops[i] as string
  const b = stops[i + 1] as string
  const f = t - i
  const ch = (h: string, n: number) => parseInt(h.slice(1 + n * 2, 3 + n * 2), 16)
  return `#${[0, 1, 2]
    .map((n) =>
      Math.round(ch(a, n) + (ch(b, n) - ch(a, n)) * f)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

function wkDesk(s: Screen, p: WinPalette, status: [string, string][]): void {
  s.fill(0, 1, W, 24, p.desk, '░', p.deskDot)
  s.fill(0, 0, W, 1, p.bar)
  let x = s.seq(1, 0, [[' ◆ ', p.hot, p.bar, true]])
  MODE_TITLES.forEach((m, i) => {
    const on = i === 0
    const bg = on ? p.accent : p.bar
    x = s.seq(x, 0, [
      [' ', undefined, bg],
      [m[0] as string, on ? p.accentFg : p.hot, bg, true],
      [`${m.slice(1)} `, on ? p.accentFg : p.barFg, bg, on],
    ])
  })
  s.right(79, 0, [[' / Menu ', p.barFg, p.bar]])
  s.fill(0, 25, W, 1, p.bar)
  let k = 1
  for (const [key, l] of status)
    k = s.seq(k, 25, [
      [` ${key}`, p.hot, p.bar, true],
      [` ${l} `, p.barFg, p.bar],
    ])
}
function wkWindow(
  s: Screen,
  p: WinPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  active: boolean,
  bg = p.win,
): void {
  s.box(x, y, w, h, 'single', p.edge, bg)
  for (let i = 0; i < w; i++)
    s.fill(x + i, y, 1, 1, active ? gradAt(p.title, i / (w - 1)) : p.titleOff)
  s.put(x + 2, y, title, active ? p.titleFg : p.titleOffFg, undefined, true)
  s.put(x + w - 3, y, '×', active ? p.titleFg : p.titleOffFg)
  s.fill(x + w, y + 1, 2, h, p.shadow)
  s.fill(x + 2, y + h, w, 1, p.shadow)
}
const wkButton = (s: Screen, p: WinPalette, x: number, y: number, label: string, on: boolean) =>
  s.put(x, y, ` ${label} `, on ? p.accentFg : p.buttonFg, on ? p.accent : p.button, on) + 2
function wkBars(s: Screen, p: WinPalette, x: number, y: number, w: number, labels = true): void {
  const at = labels ? x + 5 : x
  if (labels) {
    s.put(x, y, 'was', p.dim)
    s.put(x, y + 1, 'now', p.dim)
  }
  s.bar(at, y, w, [p.was])
  s.put(at + w + 2, y, '3.2 MB', p.dim)
  s.bar(at, y + 1, Math.round(w * 0.75), p.now, w)
  s.put(at + w + 2, y + 1, '2.4 MB', p.fg, undefined, true)
}
function wkField(s: Screen, p: WinPalette, x: number, y: number, w: number): void {
  s.fill(x, y, w, 1, p.field)
  s.seq(x, y, [
    [' › ', p.hot, p.field, true],
    [PLACEHOLDER, p.ph, p.field],
  ])
}
function wkList(s: Screen, p: WinPalette, x: number, y: number, w: number): void {
  s.fill(x, y, w, 6, p.field)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(x, y + i, ` ${t}`.padEnd(w - 1), on ? p.accentFg : p.fg, on ? p.accent : p.field, on)
  })
  s.put(x + w - 1, y, '▲', p.scrollFg, p.scroll)
  s.fill(x + w - 1, y + 1, 1, 4, p.scroll, '▒', p.scrollFg)
  s.put(x + w - 1, y + 1, '■', p.fg, p.scroll)
  s.put(x + w - 1, y + 5, '▼', p.scrollFg, p.scroll)
}
const DONE_BUTTONS = [
  ['Open', false],
  ['Finder', false],
  ['Save as preset', false],
  ['Continue editing', false],
  ['↵ Home', true],
] as const

function wkHome(p: WinPalette, editorial: boolean): Grid {
  const s = new Screen(p.desk, p.fg)
  wkDesk(s, p, [
    ['Tab', 'Formats'],
    ['1–6', 'Mode'],
    ['↵', 'Open'],
    ['Ctrl-C', 'Quit'],
  ])
  wkWindow(s, p, 3, 2, 74, 20, 'Convert', true)
  if (editorial) {
    s.put(6, 5, 'FILE', p.dim)
    s.put(18, 5, 'Drop a file here', p.fg, undefined, true)
    s.put(18, 6, KINDS, p.dim)
    wkField(s, p, 18, 8, 44)
    wkButton(s, p, 65, 8, 'Open', true)
    s.hline(6, 11, 68, '─', p.faint)
    s.put(6, 13, 'MENU', p.dim)
    s.put(18, 13, '/help   /theme   /update   /extensions   /about', p.fg)
    s.hline(6, 15, 68, '─', p.faint)
    s.put(6, 17, 'VERSION', p.dim)
    s.put(18, 17, '0.7.0', p.dim)
  } else {
    s.center(
      8,
      [
        ['↓  ', p.hot],
        ['Drop a file here', p.fg, undefined, true],
      ],
      3,
      74,
    )
    s.center(10, [[KINDS, p.dim]], 3, 74)
    s.put(6, 15, 'File', p.fg)
    wkField(s, p, 12, 15, 50)
    wkButton(s, p, 65, 15, 'Open', true)
    s.put(68, 20, 'v0.7.0', p.faint)
  }
  return s.g
}
function wkPick(p: WinPalette, editorial: boolean): Grid {
  const s = new Screen(p.desk, p.fg)
  wkDesk(s, p, [
    ['↑↓', 'Choose'],
    ['↵', 'Confirm'],
    ['Esc', 'Remove file'],
    ['Ctrl-C', 'Quit'],
  ])
  wkWindow(s, p, 3, 2, 74, 20, 'Convert', false)
  wkWindow(s, p, 9, 5, 62, 16, 'Convert to', true, p.dialog)
  if (editorial) {
    s.put(12, 7, 'FILE', p.dim)
    s.put(24, 7, FILE, p.fg, undefined, true)
    s.put(24, 8, FACTS, p.dim)
    s.hline(12, 9, 56, '─', p.faint)
    s.put(12, 10, 'CONVERT TO', p.dim)
    TARGETS.forEach((t, i) => {
      const y = 10 + i
      if (i === SEL) {
        s.fill(23, y, 45, 1, p.accent)
        s.put(24, y, t, p.accentFg, p.accent, true)
        s.put(36, y, '2.4 MB     −23%', p.accentFg, p.accent, true)
      } else s.put(24, y, t, p.fg)
    })
    s.hline(12, 16, 56, '─', p.faint)
  } else {
    s.seq(12, 7, [
      [FILE, p.fg, undefined, true],
      [`  ${FACTS}`, p.dim],
    ])
    wkList(s, p, 12, 9, 24)
    s.put(40, 9, 'Estimate', p.dim)
    s.seq(40, 10, [
      ['2.4 MB', p.fg, undefined, true],
      ['  23% smaller', p.hot],
    ])
    wkBars(s, p, 40, 12, 14)
  }
  const x = wkButton(s, p, 46, 18, 'Convert', true)
  wkButton(s, p, x, 18, 'Cancel', false)
  return s.g
}
function wkDone(p: WinPalette, editorial: boolean): Grid {
  const s = new Screen(p.desk, p.fg)
  wkDesk(s, p, [
    ['←→', 'Choose'],
    ['↵', 'Confirm'],
    ['Ctrl-C', 'Quit'],
  ])
  wkWindow(s, p, 3, 2, 74, 20, 'Convert', false)
  wkWindow(s, p, 5, 5, 70, 15, 'Done', true, p.dialog)
  if (editorial) {
    s.put(8, 7, 'SAVED', p.dim)
    s.seq(20, 7, [
      ['✓ ', p.hot, undefined, true],
      ['IMG_2041.webp', p.fg, undefined, true],
    ])
    s.put(22, 8, '~/Converted', p.dim)
    s.hline(8, 9, 64, '─', p.faint)
    s.put(8, 10, 'SIZE', p.dim)
    wkBars(s, p, 20, 10, 34, false)
    s.put(20, 12, '727 KB saved · 23% smaller', p.hot)
    s.hline(8, 14, 64, '─', p.faint)
  } else {
    s.seq(8, 7, [
      ['✓ ', p.hot, undefined, true],
      ['IMG_2041.webp', p.fg, undefined, true],
    ])
    s.put(10, 8, '~/Converted', p.dim)
    wkBars(s, p, 10, 10, 36)
    s.put(15, 13, '727 KB saved · 23% smaller', p.hot)
  }
  let x = 8
  for (const [l, on] of DONE_BUTTONS) x = wkButton(s, p, x, 17, l, on)
  return s.g
}

const AMBER_WIN: WinPalette = {
  desk: '#0e0b05',
  deskDot: '#2a1d05',
  bar: '#2a1d05',
  barFg: '#ffc23d',
  hot: '#ffe39a',
  win: '#120e06',
  dialog: '#17120a',
  edge: '#7d5605',
  fg: '#ffc23d',
  dim: '#b07a10',
  faint: '#3d2a06',
  accent: '#ffc23d',
  accentFg: '#0e0b05',
  title: ['#6b4a08', '#2a1d05'],
  titleFg: '#ffe39a',
  titleOff: '#1a1306',
  titleOffFg: '#5a3f08',
  shadow: '#030201',
  field: '#070502',
  ph: '#7d5605',
  button: '#3d2a06',
  buttonFg: '#ffc23d',
  was: '#3d2a06',
  now: ['#a0700a', '#ffc23d'],
  scroll: '#2a1d05',
  scrollFg: '#7d5605',
}
const HEAT_WIN: WinPalette = {
  desk: '#121212',
  deskDot: '#1b1b1b',
  bar: '#232323',
  barFg: '#d4d4d4',
  hot: '#ff7a2e',
  win: '#1e1e1e',
  dialog: '#262626',
  edge: '#3c3c3c',
  fg: '#e9e9e9',
  dim: '#9a9a9a',
  faint: '#363636',
  accent: '#ff7a2e',
  accentFg: '#141414',
  title: ['#5a2612', '#33201a', '#262626'],
  titleFg: '#ffd6b8',
  titleOff: '#202020',
  titleOffFg: '#5f5f5f',
  shadow: '#070707',
  field: '#131313',
  ph: '#6a6a6a',
  button: '#353535',
  buttonFg: '#e9e9e9',
  was: '#3a3a3a',
  now: ['#ff3d1f', '#ff7a2e', '#ffb347', '#ffe0a3'],
  scroll: '#303030',
  scrollFg: '#555555',
}

// ─── Mac kit: J's early Mac, any palette ──────────────────────────────────

interface MacPalette {
  paper: string
  ink: string
  desk: string
  deskDot: string
  mid: string
  sel: string
  selFg: string
  def: string
  shadow: string
  mark: string
  /** Light ink on dark paper: the dithered photo is drawn by its light, not its dark. */
  dark: boolean
}
function mkDither(s: Screen, p: MacPalette, x: number, y: number, w: number, h: number): void {
  const steps = [' ', '░', '▒', '▓', '█']
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const l = lum(c / (w - 1), r / (h - 1))
      const d = p.dark ? l : 1 - l
      const i = Math.max(0, Math.min(4, Math.round(d * 5 - 0.6)))
      s.put(x + c, y + r, steps[i] as string, p.ink, p.paper)
    }
}
function mkDesk(s: Screen, p: MacPalette, keys: [string, string][]): void {
  s.fill(0, 0, W, 1, p.paper)
  let x = s.seq(1, 0, [[' ◆ ', p.mark, p.paper, true]])
  MODE_TITLES.forEach((m, i) => {
    x = s.put(x, 0, ` ${m} `, i === 0 ? p.selFg : p.ink, i === 0 ? p.sel : p.paper, i === 0)
  })
  s.right(79, 0, [['Forge ', p.ink, p.paper, true]])
  s.fill(0, 1, W, 24, p.desk, '░', p.deskDot)
  s.fill(0, 25, W, 1, p.paper)
  let k = 2
  for (const [key, l] of keys)
    k = s.seq(k, 25, [
      [key, p.ink, p.paper, true],
      [` ${l}    `, p.mid, p.paper],
    ])
}
function mkWindow(
  s: Screen,
  p: MacPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  active: boolean,
): void {
  s.box(x, y, w, h, 'single', active ? p.ink : p.mid, p.paper)
  s.put(x + 1, y, (active ? '═' : '─').repeat(w - 2), active ? p.ink : p.mid, p.paper)
  if (active) s.put(x + 2, y, ' □ ', p.ink, p.paper)
  s.center(y, [[` ${title} `, active ? p.ink : p.mid, p.paper, true]], x, w)
  s.put(x, y + 1, '├' + '─'.repeat(w - 2) + '┤', active ? p.ink : p.mid, p.paper)
  s.fill(x + w, y + 1, 1, h, p.shadow)
  s.fill(x + 1, y + h, w, 1, p.shadow)
}
function mkDialog(s: Screen, p: MacPalette, x: number, y: number, w: number, h: number): void {
  s.box(x, y, w, h, 'double', p.ink, p.paper)
  s.fill(x + w, y + 1, 1, h, p.shadow)
  s.fill(x + 1, y + h, w, 1, p.shadow)
}
function mkButton(
  s: Screen,
  p: MacPalette,
  x: number,
  y: number,
  label: string,
  isDefault: boolean,
): number {
  const w = len(label) + 4
  s.box(x, y, w, 3, isDefault ? 'double' : 'round', isDefault ? p.def : p.ink, p.paper)
  s.put(x + 2, y + 1, label, p.ink, p.paper, isDefault)
  return x + w + 1
}
function mkHome(p: MacPalette): Grid {
  const s = new Screen(p.desk, p.ink)
  mkDesk(s, p, [
    ['tab', 'formats'],
    ['1–6', 'mode'],
    ['↵', 'open'],
    ['ctrl-c', 'quit'],
  ])
  mkWindow(s, p, 3, 2, 73, 20, 'Convert', true)
  s.center(8, [['Drop a file here', p.ink, p.paper, true]], 3, 73)
  s.center(10, [[KINDS, p.mid, p.paper]], 3, 73)
  s.box(6, 15, 52, 3, 'single', p.ink, p.paper)
  s.seq(8, 16, [
    ['› ', p.mark, p.paper, true],
    [PLACEHOLDER, p.mid, p.paper],
  ])
  mkButton(s, p, 62, 15, 'Open', true)
  return s.g
}
function mkPick(p: MacPalette): Grid {
  const s = new Screen(p.desk, p.ink)
  mkDesk(s, p, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
    ['esc', 'remove file'],
    ['ctrl-c', 'quit'],
  ])
  mkWindow(s, p, 3, 2, 73, 20, 'Convert', false)
  mkDialog(s, p, 10, 4, 60, 19)
  mkDither(s, p, 13, 6, 16, 7)
  s.put(32, 6, FILE, p.ink, p.paper, true)
  s.put(32, 7, FACTS, p.mid, p.paper)
  s.put(32, 9, 'Convert to', p.ink, p.paper, true)
  s.box(32, 10, 22, 8, 'single', p.ink, p.paper)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(33, 11 + i, ` ${t}`.padEnd(19), on ? p.selFg : p.ink, on ? p.sel : p.paper, on)
  })
  s.put(52, 11, '▲', p.ink, p.paper)
  s.fill(52, 12, 1, 4, p.paper, '░', p.mid)
  s.put(52, 16, '▼', p.ink, p.paper)
  s.put(13, 14, 'Estimate', p.mid, p.paper)
  s.put(13, 15, '2.4 MB', p.ink, p.paper, true)
  s.put(13, 16, '23% smaller', p.mark, p.paper)
  const x = mkButton(s, p, 45, 19, 'Cancel', false)
  mkButton(s, p, x, 19, 'Convert', true)
  return s.g
}
function mkDone(p: MacPalette): Grid {
  const s = new Screen(p.desk, p.ink)
  mkDesk(s, p, [
    ['←→', 'choose'],
    ['↵', 'confirm'],
    ['ctrl-c', 'quit'],
  ])
  mkWindow(s, p, 3, 2, 73, 20, 'Convert', false)
  mkDialog(s, p, 3, 5, 74, 16)
  mkDither(s, p, 6, 7, 16, 7)
  s.seq(25, 7, [
    ['✓ ', p.mark, p.paper, true],
    ['IMG_2041.webp', p.ink, p.paper, true],
  ])
  s.put(27, 8, '~/Converted', p.mid, p.paper)
  s.seq(27, 10, [
    ['Was  ', p.mid, p.paper],
    ['3.2 MB', p.ink, p.paper],
  ])
  s.seq(27, 11, [
    ['Now  ', p.mid, p.paper],
    ['2.4 MB', p.ink, p.paper, true],
    ['   727 KB saved · 23% smaller', p.mark, p.paper],
  ])
  let x = 6
  for (const l of ['Open', 'Finder', 'Save as preset', 'Continue editing'])
    x = mkButton(s, p, x, 16, l, false)
  mkButton(s, p, x, 16, 'Home', true)
  return s.g
}

const HEAT_MAC: MacPalette = {
  paper: '#ecebe6',
  ink: '#141414',
  desk: '#b9b7b0',
  deskDot: '#8e8c85',
  mid: '#6b6a64',
  sel: '#f0601f',
  selFg: '#141414',
  def: '#e0541a',
  shadow: '#141414',
  mark: '#d4501a',
  dark: false,
}
const NIGHT_MAC: MacPalette = {
  paper: '#171717',
  ink: '#ebe8df',
  desk: '#222222',
  deskDot: '#363636',
  mid: '#8f8c85',
  sel: '#ebe8df',
  selFg: '#171717',
  def: '#ebe8df',
  shadow: '#000000',
  mark: '#ebe8df',
  dark: true,
}
const AMBER_MAC: MacPalette = {
  paper: '#100c05',
  ink: '#ffc23d',
  desk: '#0a0803',
  deskDot: '#3a2806',
  mid: '#a0700a',
  sel: '#ffc23d',
  selFg: '#100c05',
  def: '#ffc23d',
  shadow: '#000000',
  mark: '#ffe39a',
  dark: true,
}

// ─── Colour on System 1: the mode colours come back for wayfinding ────────

/** Today's six mode colours (theme.ts DARK), and the same hues deepened to read on paper. */
const MODE_DARK = ['#55c7d9', '#79c98b', '#ff6b4a', '#b39ae8', '#e63946', '#f27ba8']
const MODE_PAPER = ['#12869a', '#2e8f45', '#d0472a', '#7a5cc4', '#c22a36', '#c94a7c']

interface ColourMac extends MacPalette {
  stripe: string
  marks: string[]
}
/** mk* with the window stripes and a ■ before each menu mode in its colour. */
function cmDesk(s: Screen, p: ColourMac): void {
  s.fill(0, 0, W, 1, p.paper)
  let x = s.seq(1, 0, [[' ◆ ', p.mark, p.paper, true]])
  MODE_TITLES.forEach((m, i) => {
    const on = i === 0
    x = s.seq(x, 0, [
      [' ■', p.marks[i] as string, on ? p.sel : p.paper],
      [` ${m} `, on ? p.selFg : p.ink, on ? p.sel : p.paper, on],
    ])
  })
  s.right(79, 0, [['Forge ', p.ink, p.paper, true]])
}
function cmStripes(s: Screen, p: ColourMac, x: number, y: number, w: number): void {
  for (let i = x + 1; i < x + w - 1; i++) {
    const c = s.g[y]?.[i]
    if (c?.ch === '═') s.g[y]![i] = { ...c, fg: p.stripe }
  }
}
function cmHome(p: ColourMac): Grid {
  const s = new Screen(p.desk, p.ink)
  mkHome(p).forEach((row, y) => (s.g[y] = row))
  cmDesk(s, p)
  cmStripes(s, p, 3, 2, 73)
  s.center(7, [['↓', p.stripe, p.paper, true]], 3, 73)
  return s.g
}
function cmPick(p: ColourMac): Grid {
  const s = new Screen(p.desk, p.ink)
  mkPick(p).forEach((row, y) => (s.g[y] = row))
  cmDesk(s, p)
  return s.g
}
function cmDone(p: ColourMac): Grid {
  const s = new Screen(p.desk, p.ink)
  mkDone(p).forEach((row, y) => (s.g[y] = row))
  cmDesk(s, p)
  return s.g
}
const COLOUR_MAC: ColourMac = {
  ...HEAT_MAC,
  sel: MODE_PAPER[0] as string,
  selFg: '#ffffff',
  def: MODE_PAPER[0] as string,
  mark: MODE_PAPER[0] as string,
  stripe: MODE_PAPER[0] as string,
  marks: MODE_PAPER,
}
const NIGHT_COLOUR_MAC: ColourMac = {
  ...NIGHT_MAC,
  sel: MODE_DARK[0] as string,
  selFg: '#171717',
  def: MODE_DARK[0] as string,
  mark: MODE_DARK[0] as string,
  stripe: MODE_DARK[0] as string,
  marks: MODE_DARK,
}

// ─── Platinum: grey bevelled chrome, mode-coloured title bars ─────────────

const PL = {
  desk: '#1a1a1a',
  deskDot: '#272727',
  chrome: '#c9c9c9',
  light: '#f4f4f4',
  dark: '#6a6a6a',
  ink: '#141414',
  mid: '#555555',
  field: '#f6f6f6',
  bar: '#d6d6d6',
  title: ['#127f93', '#4f6fb8', '#6d58b8'],
  sel: '#127f93',
}
function bevel(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  inset = false,
  bg = PL.chrome,
): void {
  const hi = inset ? PL.dark : PL.light
  const lo = inset ? PL.light : PL.dark
  s.fill(x, y, w, h, bg)
  s.put(x, y, '┌' + '─'.repeat(w - 2), hi, bg)
  s.put(x + w - 1, y, '┐', lo, bg)
  for (let r = y + 1; r < y + h - 1; r++) {
    s.put(x, r, '│', hi, bg)
    s.put(x + w - 1, r, '│', lo, bg)
  }
  s.put(x, y + h - 1, '└', hi, bg)
  s.put(x + 1, y + h - 1, '─'.repeat(w - 2) + '┘', lo, bg)
}
function plDesk(s: Screen, keys: [string, string][]): void {
  s.fill(0, 1, W, 24, PL.desk, '░', PL.deskDot)
  s.fill(0, 0, W, 1, PL.bar)
  let x = s.seq(1, 0, [[' ◆ ', PL.ink, PL.bar, true]])
  MODE_TITLES.forEach((m, i) => {
    const on = i === 0
    x = s.seq(x, 0, [
      [' ■', on ? '#ffffff' : (MODE_PAPER[i] as string), on ? PL.sel : PL.bar],
      [` ${m} `, on ? '#ffffff' : PL.ink, on ? PL.sel : PL.bar, on],
    ])
  })
  s.right(79, 0, [['Forge ', PL.ink, PL.bar, true]])
  s.fill(0, 25, W, 1, PL.bar)
  let k = 2
  for (const [key, l] of keys)
    k = s.seq(k, 25, [
      [key, PL.ink, PL.bar, true],
      [` ${l}    `, PL.mid, PL.bar],
    ])
}
function plWindow(
  s: Screen,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  active: boolean,
): void {
  bevel(s, x, y, w, h)
  for (let i = 1; i < w - 1; i++)
    s.fill(x + i, y + 1, 1, 1, active ? gradAt(PL.title, (i - 1) / (w - 3)) : '#8c8c8c')
  s.put(x + 2, y + 1, title, active ? '#ffffff' : '#d0d0d0', undefined, true)
  s.seq(x + w - 8, y + 1, [[' _ ', PL.ink, PL.chrome], [' '], [' × ', PL.ink, PL.chrome]])
  s.fill(x + w, y + 1, 1, h, '#050505')
  s.fill(x + 1, y + h, w, 1, '#050505')
}
function plButton(s: Screen, x: number, y: number, label: string, isDefault: boolean): number {
  const w = len(label) + 4
  bevel(s, x, y, w, 3)
  if (isDefault) {
    s.put(x, y, '┏' + '━'.repeat(w - 2) + '┓', PL.ink, PL.chrome)
    s.put(x, y + 1, '┃', PL.ink, PL.chrome)
    s.put(x + w - 1, y + 1, '┃', PL.ink, PL.chrome)
    s.put(x, y + 2, '┗' + '━'.repeat(w - 2) + '┛', PL.ink, PL.chrome)
  }
  s.put(x + 2, y + 1, label, PL.ink, PL.chrome, isDefault)
  return x + w + 1
}
function plHome(): Grid {
  const s = new Screen(PL.desk, PL.ink)
  plDesk(s, [
    ['tab', 'formats'],
    ['1–6', 'mode'],
    ['↵', 'open'],
    ['ctrl-c', 'quit'],
  ])
  plWindow(s, 3, 2, 73, 20, 'Convert', true)
  s.center(
    8,
    [
      ['↓  ', PL.sel, PL.chrome, true],
      ['Drop a file here', PL.ink, PL.chrome, true],
    ],
    3,
    73,
  )
  s.center(10, [[KINDS, PL.mid, PL.chrome]], 3, 73)
  bevel(s, 6, 15, 52, 3, true, PL.field)
  s.seq(8, 16, [
    ['› ', PL.sel, PL.field, true],
    [PLACEHOLDER, '#777777', PL.field],
  ])
  plButton(s, 62, 15, 'Open', true)
  return s.g
}
function plPick(): Grid {
  const s = new Screen(PL.desk, PL.ink)
  plDesk(s, [
    ['↑↓', 'choose'],
    ['↵', 'confirm'],
    ['esc', 'remove file'],
    ['ctrl-c', 'quit'],
  ])
  plWindow(s, 3, 2, 73, 20, 'Convert', false)
  plWindow(s, 10, 4, 60, 19, 'Convert to', true)
  for (let r = 0; r < 7; r++)
    for (let c = 0; c < 16; c++) {
      const u = c / 15
      const v = r / 6
      const wave = Math.sin(u * 19) * 22 + Math.cos(v * 17) * 22
      const k = (n: number) =>
        Math.max(0, Math.min(255, Math.round(n)))
          .toString(16)
          .padStart(2, '0')
      s.fill(
        13 + c,
        7 + r,
        1,
        1,
        `#${k(u * 200 + 30 + wave)}${k(v * 160 + 50 + wave)}${k(180 - u * 90 + wave)}`,
      )
    }
  s.put(32, 7, FILE, PL.ink, PL.chrome, true)
  s.put(32, 8, FACTS, PL.mid, PL.chrome)
  s.put(32, 10, 'Convert to', PL.ink, PL.chrome, true)
  bevel(s, 32, 11, 22, 8, true, PL.field)
  TARGETS.forEach((t, i) => {
    const on = i === SEL
    s.put(33, 12 + i, ` ${t}`.padEnd(20), on ? '#ffffff' : PL.ink, on ? PL.sel : PL.field, on)
  })
  s.put(13, 15, 'Estimate', PL.mid, PL.chrome)
  s.put(13, 16, '2.4 MB', PL.ink, PL.chrome, true)
  s.put(13, 17, '23% smaller', '#2e8f45', PL.chrome, true)
  const x = plButton(s, 45, 19, 'Cancel', false)
  plButton(s, x, 19, 'Convert', true)
  return s.g
}
function plDone(): Grid {
  const s = new Screen(PL.desk, PL.ink)
  plDesk(s, [
    ['←→', 'choose'],
    ['↵', 'confirm'],
    ['ctrl-c', 'quit'],
  ])
  plWindow(s, 3, 2, 73, 20, 'Convert', false)
  plWindow(s, 3, 5, 74, 16, 'Done', true)
  s.seq(6, 8, [
    ['✓ ', '#2e8f45', PL.chrome, true],
    ['IMG_2041.webp', PL.ink, PL.chrome, true],
  ])
  s.put(8, 9, '~/Converted', PL.mid, PL.chrome)
  s.seq(8, 11, [
    ['Was  ', PL.mid, PL.chrome],
    ['3.2 MB', PL.ink, PL.chrome],
  ])
  bevel(s, 22, 11, 42, 1, true, PL.field)
  s.fill(22, 11, 42, 1, '#9a9a9a')
  s.seq(8, 12, [
    ['Now  ', PL.mid, PL.chrome],
    ['2.4 MB', PL.ink, PL.chrome, true],
  ])
  for (let i = 0; i < 32; i++) s.fill(22 + i, 12, 1, 1, gradAt(PL.title, i / 31))
  s.put(22, 13, '727 KB saved · 23% smaller', '#2e8f45', PL.chrome, true)
  let x = 6
  for (const l of ['Open', 'Finder', 'Save as preset', 'Continue editing'])
    x = plButton(s, x, 16, l, false)
  plButton(s, x, 16, 'Home', true)
  return s.g
}

// ─── Phosphor, easier to read: hierarchy, meaning colours, scanlines ──────

interface Tube {
  bg: string
  top: string
  hi: string
  mid: string
  dim: string
  faint: string
  label: string
  sel: string
  selFg: string
  ok: string
  /** Every other row's background, for scanlines; none when absent. */
  scan?: string
  /** Each mode's own tube colour, for the tab row. */
  tabs?: string[]
}
function scanlines(s: Screen, t: Tube): void {
  if (!t.scan) return
  s.g.forEach((row, y) => {
    if (y % 2) row.forEach((c, x) => c.bg === t.bg && (row[x] = { ...c, bg: t.scan }))
  })
}
function tbHead(s: Screen, t: Tube, right: Part[]): void {
  s.seq(4, 1, [
    ['FORGE', t.top, undefined, true],
    [' v0.7.0', t.dim],
  ])
  s.right(76, 1, right)
  s.hline(4, 2, 72, '═', t.dim)
}
function tbKeys(s: Screen, t: Tube, keys: [string, string][], right: [string, string][]): void {
  s.hline(4, 24, 72, '═', t.dim)
  const part = ([k, l]: [string, string]): Part[] => [
    ['[', t.dim],
    [k, t.top, undefined, true],
    [']', t.dim],
    [` ${l}  `, t.mid],
  ]
  s.seq(4, 25, keys.flatMap(part))
  s.right(
    76,
    25,
    right.flatMap(part).map((p, i, a) => (i === a.length - 1 ? [p[0].trimEnd(), p[1]] : p) as Part),
  )
}
type Part = [text: string, fg?: string, bg?: string, bold?: boolean]
function tbHome(t: Tube): Grid {
  const s = new Screen(t.bg, t.hi)
  tbHead(s, t, [
    ['● ', t.ok],
    ['READY', t.label],
  ])
  let x = 4
  MODES.forEach((m, i) => {
    const label = ` ${i + 1} ${m.toUpperCase()} `
    const tube = t.tabs?.[i]
    x =
      (i === 0
        ? s.put(x, 4, label, t.selFg, tube ?? t.sel, true)
        : s.put(x, 4, label, tube ?? t.mid)) + 1
  })
  s.box(4, 7, 72, 9, 'single', t.dim)
  s.center(10, [
    ['↓ ', t.ok, undefined, true],
    ['Drop a file here', t.top, undefined, true],
  ])
  s.center(12, [[KINDS, t.label]])
  s.seq(4, 19, [
    ['> ', t.top, undefined, true],
    [' ', undefined, t.hi],
    [' '],
    [PLACEHOLDER, t.dim],
  ])
  tbKeys(
    s,
    t,
    [
      ['TAB', 'formats'],
      ['1-6', 'mode'],
      ['/', 'menu'],
    ],
    [['^C', 'quit']],
  )
  scanlines(s, t)
  return s.g
}
function tbPick(t: Tube): Grid {
  const s = new Screen(t.bg, t.hi)
  tbHead(s, t, [
    ['CONVERT', t.top, undefined, true],
    [' · FORMAT', t.label],
  ])
  s.seq(4, 4, [
    ['SOURCE   ', t.label],
    [FILE, t.top, undefined, true],
  ])
  s.put(13, 5, FACTS, t.mid)
  s.put(4, 8, 'CONVERT TO', t.label)
  TARGETS.forEach((f, i) => {
    const y = 10 + i
    if (i === SEL) {
      s.fill(4, y, 72, 1, t.sel)
      s.put(4, y, `> ${f} `.padEnd(52, '.') + ' 2.4 MB   −23%', t.selFg, t.sel, true)
    } else s.put(6, y, f, t.hi)
  })
  s.seq(4, 18, [['EST. SIZE  ', t.label]])
  s.put(15, 18, '▓'.repeat(31), t.ok)
  s.put(46, 18, '░'.repeat(9), t.faint)
  s.seq(57, 18, [
    ['2.4 MB  ', t.top, undefined, true],
    ['−23%', t.ok, undefined, true],
  ])
  tbKeys(
    s,
    t,
    [
      ['↑↓', 'choose'],
      ['RET', 'confirm'],
      ['ESC', 'remove file'],
    ],
    [['^C', 'quit']],
  )
  scanlines(s, t)
  return s.g
}
function tbDone(t: Tube): Grid {
  const s = new Screen(t.bg, t.hi)
  tbHead(s, t, [
    ['CONVERT', t.top, undefined, true],
    [' · DONE', t.label],
  ])
  s.seq(4, 4, [
    [' OK ', t.bg, t.ok, true],
    ['  IMG_2041.webp', t.top, undefined, true],
    [' written', t.mid],
  ])
  s.seq(4, 6, [
    ['DEST     ', t.label],
    ['~/Converted', t.hi],
  ])
  s.seq(4, 9, [
    ['BEFORE   ', t.label],
    ['3.2 MB', t.mid],
  ])
  s.put(20, 9, '▓'.repeat(40), t.dim)
  s.seq(4, 10, [
    ['AFTER    ', t.label],
    ['2.4 MB', t.top, undefined, true],
  ])
  s.put(20, 10, '▓'.repeat(30), t.ok)
  s.seq(4, 12, [
    ['SAVED    ', t.label],
    ['727 KB · 23% smaller', t.ok, undefined, true],
  ])
  let x = 4
  ACTIONS.forEach(([k, l], i) => {
    x =
      i === 0
        ? s.put(x, 17, ` ${k} ${l} `, t.selFg, t.sel, true) + 2
        : s.seq(x, 17, [
            [k, t.top, undefined, true],
            [` ${l}`, t.hi],
          ]) + 3
  })
  tbKeys(
    s,
    t,
    [
      ['←→', 'choose'],
      ['RET', 'confirm'],
    ],
    [['^C', 'quit']],
  )
  scanlines(s, t)
  return s.g
}
const MODES = ['convert', 'compress', 'pdf', 'edit', 'transcribe', 'colour']

const SCAN_AMBER: Tube = {
  bg: '#0c0904',
  scan: '#141007',
  top: '#fff1c4',
  hi: '#ffc23d',
  mid: '#d6981c',
  dim: '#7d5605',
  faint: '#33240a',
  label: '#b07a10',
  sel: '#ffc23d',
  selFg: '#0c0904',
  ok: '#fff1c4',
}
const TWO_TUBE: Tube = {
  bg: '#0d0a05',
  top: '#ffe6a8',
  hi: '#ffc23d',
  mid: '#d6981c',
  dim: '#7d5605',
  faint: '#33240a',
  label: '#b07a10',
  sel: '#ffc23d',
  selFg: '#0d0a05',
  ok: '#7cf29a',
}
const MAINFRAME: Tube = {
  bg: '#030a05',
  top: '#eaffef',
  hi: '#5cf08a',
  mid: '#3fbf65',
  dim: '#2a7f45',
  faint: '#0f3a1c',
  label: '#4fd8d2',
  sel: '#ffe14d',
  selFg: '#030a05',
  ok: '#eaffef',
}
const TUBES: Tube = {
  ...SCAN_AMBER,
  scan: undefined,
  tabs: ['#ffc23d', '#5cf08a', '#ff7b5c', '#e8e8e8', '#5fd8ff', '#d9a0ff'],
}
const greenTube: Tube = {
  bg: '#030a05',
  top: '#eaffef',
  hi: '#5cf08a',
  mid: '#3fbf65',
  dim: '#2a7f45',
  faint: '#0f3a1c',
  label: '#3fbf65',
  sel: '#5cf08a',
  selFg: '#030a05',
  ok: '#eaffef',
  tabs: TUBES.tabs,
}
/** Home on compress: the whole tube turns green. */
function tubesCompress(): Grid {
  const g = tbHome({ ...greenTube, sel: '#5cf08a' })
  const s = new Screen(greenTube.bg, greenTube.hi)
  g.forEach((row, y) => (s.g[y] = row))
  let x = 4
  MODES.forEach((m, i) => {
    const label = ` ${i + 1} ${m.toUpperCase()} `
    const tube = TUBES.tabs?.[i] as string
    x =
      (i === 1
        ? s.put(x, 4, label, greenTube.bg, tube, true)
        : s.put(x, 4, label, tube, greenTube.bg)) + 1
  })
  return s.g
}

// ─── The page ─────────────────────────────────────────────────────────────

const find = (id: string): PageConcept => {
  const c = round1.find((x) => x.id === id) ?? round2.find((x) => x.id === id)
  if (!c) throw new Error(`no concept ${id}`)
  return c
}
const carried = (id: string, earlier: 'like' | 'potential'): PageConcept => {
  const c = find(id)
  return {
    ...c,
    earlier,
    tab: `${(c.tab ?? id).replace(/ [♥◇]$/, '')} ${earlier === 'like' ? '♥' : '◇'}`,
  }
}

export const concepts: PageConcept[] = [
  { ...find('T0') },
  carried('B', 'like'),
  carried('G', 'like'),
  carried('I', 'like'),
  carried('J', 'like'),
  carried('M', 'like'),
  carried('A', 'potential'),
  carried('E', 'potential'),
  carried('F', 'potential'),
  carried('K', 'potential'),
  carried('O', 'potential'),
  {
    tab: 'P · Amber windows',
    id: 'P',
    name: 'Amber windows',
    idea: 'B’s desktop, menu bar, dialogs and shadows, drawn entirely in G’s one amber at a few strengths. Selection and the main button are amber in reverse. Windows × Phosphor.',
    html: three(
      AMBER_WIN.desk,
      AMBER_WIN.fg,
      wkHome(AMBER_WIN, false),
      wkPick(AMBER_WIN, false),
      wkDone(AMBER_WIN, false),
    ),
  },
  {
    tab: 'Q · Amber System 1',
    id: 'Q',
    name: 'Amber System 1',
    idea: 'J’s early-Mac chrome (striped title bar, double-bordered default button, dithered photo) in G’s amber on black. Same mood as P, different chrome: Mac instead of DOS. System 1 × Phosphor.',
    html: three(
      AMBER_MAC.desk,
      AMBER_MAC.ink,
      mkHome(AMBER_MAC),
      mkPick(AMBER_MAC),
      mkDone(AMBER_MAC),
    ),
  },
  {
    tab: 'R · Night System 1',
    id: 'R',
    name: 'Night System 1',
    idea: 'J turned to night: warm white ink on near-black, so it sits in a dark terminal without painting it light. Everything else is J: stripes, black shadows, dithered photo, one ink and one grey.',
    html: three(
      NIGHT_MAC.desk,
      NIGHT_MAC.ink,
      mkHome(NIGHT_MAC),
      mkPick(NIGHT_MAC),
      mkDone(NIGHT_MAC),
    ),
  },
  {
    tab: 'S · Heat System 1',
    id: 'S',
    name: 'Heat System 1',
    idea: 'J on paper with A’s one heat colour: the active menu, the selected row, the default button’s border and the ✓ glow orange. Everything else stays ink on paper. System 1 × Ember.',
    html: three(HEAT_MAC.desk, HEAT_MAC.ink, mkHome(HEAT_MAC), mkPick(HEAT_MAC), mkDone(HEAT_MAC)),
  },
  {
    tab: 'T · Heat windows, spec inside',
    id: 'T',
    name: 'Heat windows, spec inside',
    idea: 'I’s windows and heat colour outside; E’s label column and rules inside each window and dialog. The chrome is retro, the content reads like a spec sheet. Heat windows × Editorial.',
    html: three(
      HEAT_WIN.desk,
      HEAT_WIN.fg,
      wkHome(HEAT_WIN, true),
      wkPick(HEAT_WIN, true),
      wkDone(HEAT_WIN, true),
    ),
  },
  {
    tab: 'U · System 7 colour',
    id: 'U',
    name: 'System 7 colour',
    idea: 'Your note: System 1 is cool but hard to find your way in without colour. So the mode colours come back, deepened to read on paper: a ■ before each mode in the menu bar, and the active mode’s colour on the menu, the title stripes, the selected row and the default button. Everything else stays ink on paper. System 1 × Windows.',
    html: three(
      COLOUR_MAC.desk,
      COLOUR_MAC.ink,
      cmHome(COLOUR_MAC),
      cmPick(COLOUR_MAC),
      cmDone(COLOUR_MAC),
    ),
  },
  {
    tab: 'V · Platinum',
    id: 'V',
    name: 'Platinum',
    idea: 'Grey bevelled chrome like Mac OS 8 and Windows 98: light top-left edges, dark bottom-right edges, sunken fields, a heavy border on the default button. Title bars carry the mode’s colour as a gradient (convert’s cyan → violet, as today). The photo shows in full colour. System 1 × Windows, more Windows.',
    html: three(PL.desk, PL.ink, plHome(), plPick(), plDone()),
  },
  {
    tab: 'W · Night System 7',
    id: 'W',
    name: 'Night System 7',
    idea: 'U for a dark terminal: R’s warm-white ink on near-black, with today’s own mode colours (convert cyan) on the menu, stripes, selection and default button.',
    html: three(
      NIGHT_COLOUR_MAC.desk,
      NIGHT_COLOUR_MAC.ink,
      cmHome(NIGHT_COLOUR_MAC),
      cmPick(NIGHT_COLOUR_MAC),
      cmDone(NIGHT_COLOUR_MAC),
    ),
  },
  {
    tab: 'X · Scanline amber',
    id: 'X',
    name: 'Scanline amber',
    idea: 'G made easier to read without adding a colour: four clear strengths (near-white for what matters, amber for text, darker amber for labels, faint for frames), normal case instead of capitals except labels, and faint scanlines from every other row’s background, the one CRT effect a terminal can draw honestly.',
    html: three(
      SCAN_AMBER.bg,
      SCAN_AMBER.hi,
      tbHome(SCAN_AMBER),
      tbPick(SCAN_AMBER),
      tbDone(SCAN_AMBER),
    ),
  },
  {
    tab: 'Y · Two phosphors',
    id: 'Y',
    name: 'Two phosphors',
    idea: 'Amber for everything, plus green phosphor only for good news: the ready light, the estimate, the smaller size, the OK. Colour by meaning, so your eye finds the result first.',
    html: three(TWO_TUBE.bg, TWO_TUBE.hi, tbHome(TWO_TUBE), tbPick(TWO_TUBE), tbDone(TWO_TUBE)),
  },
  {
    tab: 'Z · Mainframe',
    id: 'Z',
    name: 'Mainframe',
    idea: 'A green-screen like an IBM 3270, which used colour for kinds of field: green for text, turquoise for labels, white for values, yellow for the selected row. Still a CRT, but each colour has one job.',
    html: three(
      MAINFRAME.bg,
      MAINFRAME.hi,
      tbHome(MAINFRAME),
      tbPick(MAINFRAME),
      tbDone(MAINFRAME),
    ),
  },
  {
    tab: 'AA · Tube per mode',
    id: 'AA',
    name: 'Tube per mode',
    idea: 'Each mode is its own phosphor: convert amber, compress green, pdf red, edit white, transcribe cyan, colour violet. The screen stays one colour, but changing mode changes the tube, so colour tells you where you are. The tab row shows every tube. Second screen: Home on compress.',
    html: flow(TUBES.bg, TUBES.hi, [
      ['1 · Home (convert)', tbHome(TUBES)],
      ['1b · Home (compress)', tubesCompress()],
      ['2 · Pick a format', tbPick(TUBES)],
      ['3 · Done', tbDone(TUBES)],
    ]),
  },
]

// What each look is, where it comes from, and how it differs from its neighbours (asked for 2026-12-21).
export const NOTES: Record<string, [what: string, from: string, differs: string]> = {
  T0: [
    'The app as it ships today.',
    'Forge’s own design: hatched FORGE band, one colour per mode.',
    'The baseline every other look is measured against.',
  ],
  B: [
    'A text-mode desktop: menu bar, a framed window, light grey dialogs with buttons and drop shadows.',
    'DOS programs of 1990–92: Borland’s Turbo Vision (Turbo Pascal 6), MS-DOS Edit, QBasic.',
    'The only look with light dialogs on a dark desk. I, P and T keep this frame and change the colour.',
  ],
  G: [
    'An amber monitor: one colour at three strengths, labels in capitals, [KEY] brackets, the selected row in reverse.',
    '1980s monochrome terminals and monitors with amber phosphor, such as the DEC VT220 and Wyse terminals.',
    'No windows, just text on the tube. X, Y, Z and AA are this look made easier to read.',
  ],
  I: [
    'B’s windows and dialogs, but near-black with one heat orange for title bars, selection and the main button.',
    'No single precedent: Turbo Vision’s layout with a modern one-accent rule (Teenage Engineering).',
    'Same frame as B; B is grey and cyan, I is dark and warm. P is this frame in amber.',
  ],
  J: [
    'The first Mac in one ink on paper: striped title bars, a close box, a dotted grey desktop, double-bordered default button.',
    'Macintosh System 1 (1984): Bill Atkinson’s QuickDraw, Susan Kare’s icons and fonts.',
    'The only all-paper look with no colour. S, U and V add colour to it; R and Q make it dark.',
  ],
  M: [
    'Editorial’s label column and rules, drawn in Phosphor’s amber.',
    'Printed technical manuals laid out on a grid, shown on an amber monitor.',
    'You are right that it is close to G: same colours. Only the layout differs (label column instead of tabs and a box).',
  ],
  A: [
    'One colour for the whole app, the colours of hot metal (red → orange → pale gold), on plain dark screens.',
    'Forge’s own name: forging heat. The one-accent rule of modern hardware like Teenage Engineering.',
    'No frames at all. I, S and T borrow its heat colour for framed looks.',
  ],
  E: [
    'A printed spec sheet: label column on the left, thick and thin rules, one red. No boxes or fills.',
    'Swiss (International) Typographic Style of the 1950s–60s, and printed product datasheets.',
    'Structure only, no chrome. M puts it in amber; T puts it inside windows.',
  ],
  F: [
    'The app is one floating panel: a field on top and a list below, keys on the right.',
    'Launchers and command palettes: Quicksilver (2003), Spotlight (2005), Sublime Text’s palette (2011), Raycast (2020).',
    'The only modern, non-retro look still in the set.',
  ],
  K: [
    'Two panels and a key bar: your folder on the left, the task on the right.',
    'Norton Commander (1986, John Socha), later Midnight Commander (1994) and Far Manager.',
    'The only look that adds a folder browser, so it changes how you pick files, not only how things look.',
  ],
  O: [
    'Broadcast teletext: page header with the time, coloured title band, index with page numbers, four coloured keys.',
    'BBC Ceefax (1974) and other teletext services; the four coloured Fastext keys came later.',
    'Colour by page and by key, on black. The only look with a TV, not computer, precedent.',
  ],
  P: [
    'B’s windows and dialogs, drawn only in amber.',
    'Real: DOS programs like Turbo Vision run on amber monochrome monitors, where every colour became a shade of amber.',
    'Same frame as B and I, colour of G. Compare with Q: same amber, DOS frame vs Mac frame.',
  ],
  Q: [
    'J’s early-Mac frames in amber on black.',
    'Imagined: the first Macs had white-phosphor screens, never amber.',
    'Compare with P: same amber, Mac frame (stripes, round buttons, dotted photo) vs DOS frame.',
  ],
  R: [
    'J with warm-white ink on near-black, so it sits in a dark terminal.',
    'Imagined: an inverted System 1, in the spirit of later dark modes (macOS 2018).',
    'Identical to J except light vs dark. W is this with mode colours.',
  ],
  S: [
    'J on paper, with one heat orange on the active menu, the selected row and the main button.',
    'System 7 (1991) let you pick one highlight colour for selections on an otherwise black-and-white desktop.',
    'One fixed colour everywhere. U changes the colour with the mode instead.',
  ],
  T: [
    'I’s windows outside; E’s label column and rules inside each window.',
    'No single precedent: a remix of two looks you rated (I liked, E potential).',
    'Same frame and colour as I; only the inside layout differs.',
  ],
  U: [
    'J with the mode colours back: a coloured square per mode in the menu, and the current mode’s colour on stripes, selection and buttons.',
    'System 7 (1991), which added colour accents and colour icons to the black-and-white Mac.',
    'Answers your “hard to navigate without colour”. Differs from S: the colour tells you the mode.',
  ],
  V: [
    'Grey 3D chrome with light top-left and dark bottom-right edges; title bars in the mode’s colour gradient.',
    'Mac OS 8’s Platinum look (1997) and Windows 95/98; gradient title bars came with Windows 98.',
    'The most “Windows” of the Mac family, and the only one with a full-colour photo.',
  ],
  W: [
    'U for a dark terminal: warm-white ink on near-black, today’s own mode colours.',
    'System 7’s colour accents on R’s night palette.',
    'Identical to U except light vs dark; differs from R only by the colour.',
  ],
  X: [
    'G made easier to read without a second colour: four clear strengths, normal case, faint scanlines.',
    'The visible scanlines of low-resolution CRT monitors, and amber terminals like the VT220.',
    'Still one colour. Compare with Y and Z, which add colour to help reading.',
  ],
  Y: [
    'Amber for everything, green only for good news: ready, the estimate, the smaller size, OK.',
    'No screen precedent; borrows the rule of indicator lamps on old equipment, where green means OK.',
    'One extra colour with one meaning. Z gives several colours one job each.',
  ],
  Z: [
    'A green screen where each colour has one job: text green, labels turquoise, values white, selection yellow.',
    'IBM 3270 colour terminals (the 3279, 1979), which coloured each kind of field differently.',
    'The most colours of the CRT group, but each colour is a rule, not decoration.',
  ],
  AA: [
    'Each mode is its own phosphor colour: convert amber, compress green, and so on. The whole screen changes with the mode.',
    'Monochrome monitors came in green, amber or white phosphor, one per machine; here, one per mode.',
    'Colour tells you where you are, like U and W, but on a CRT.',
  ],
}
const noted = concepts.map((c) => {
  const n = NOTES[c.id]
  return n ? { ...c, idea: `${n[0]}\n⟦FROM⟧${n[1]}\n⟦DIFF⟧${n[2]}` } : c
})

export const OVERVIEW = `<div class="box map">
<h3>How the looks differ</h3>
<p>Many look alike on purpose. Each new look changes <b>one thing</b> from a look you liked, so your rating tells me which part you like. Every look is a choice on three questions:</p>
<table>
<tr><th>Frame</th><td><b>None</b>, text on the screen: A, E, G, M, O, X, Y, Z, AA · <b>DOS windows</b>: B, I, P, T · <b>Mac windows</b>: J, Q, R, S, U, W, V · <b>Panels / launcher</b>: K, F</td></tr>
<tr><th>Colour</th><td><b>One colour only</b>: G, M, P, Q, J, R, X · <b>One accent</b>: A, I, S, T · <b>A colour per mode</b>: Today, U, V, W, AA · <b>Colour by meaning</b>: Y, Z, O</td></tr>
<tr><th>Ground</th><td><b>Paper (light)</b>: J, S, U, V · <b>Dark</b>: everything else</td></tr>
</table>
<p>Pairs that differ by one thing:</p>
<ul>
<li><b>P vs Q</b>: same amber, DOS frame vs Mac frame.</li>
<li><b>J vs R</b>, <b>U vs W</b>: same frame and colours, paper vs dark.</li>
<li><b>S vs U</b>: one fixed accent vs a colour that changes with the mode.</li>
<li><b>B vs I vs P</b>: same DOS frame in grey + cyan, dark + heat, amber.</li>
<li><b>G vs X vs Y vs Z</b>: the same CRT; X adds brightness levels, Y adds one meaning colour, Z gives each colour a job.</li>
<li><b>G vs M</b>: same amber; only the layout differs.</li>
</ul>
</div>`

const NOTE_CSS = `<style>
  .idea { white-space: pre-line; }
  .idea b { color:#e2e4ea; font-weight:620; }
  .map table { border-collapse: collapse; margin: 8px 0 12px; }
  .map th { text-align:left; vertical-align:top; padding:6px 18px 6px 0; color:#8f94a1; font-weight:600; white-space:nowrap; }
  .map td { padding:6px 0; color:#c7cbd4; }
  .map p { margin:6px 0; color:#c7cbd4; }
</style>`

const html = feedbackPage({
  page: 'reimagine-2026-12-round3',
  title: 'Forge re-imagined · round 3',
  heading: 'Forge, re-imagined: round 3',
  lede: 'Round 2 said: window chrome and one colour. Your ♥ liked looks come first (Windows, Phosphor, Heat windows, System 1, Amber spec), then ◇ potential (Ember, Editorial, Palette, Commander, Teletext). Device and Bins are gone. New looks P–T cross the liked ones. After your notes: U–W put colour back into System 1 so it is easier to find your way, and X–AA explore the phosphor look while making it easier to read. Same three moments, same file, today’s words and keys. Each look says what it is, where it comes from, and how it differs.',
  before: style + NOTE_CSS + OVERVIEW,
  concepts: noted,
})
  .replace(/⟦FROM⟧/g, '<b>Comes from:</b> ')
  .replace(/⟦DIFF⟧/g, '<b>How it differs:</b> ')
// The Figma canvas page imports this file; only running it writes the page.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync('mockups/reimagine-2026-12-round3.html', html)
  console.log('mockups/reimagine-2026-12-round3.html')
}
