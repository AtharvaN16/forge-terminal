/**
 * A PDF's own text, used to mend what OCR read off its drawn page (spec
 * 2026-10-23-extract-text-design §6). OCR keeps the layout — paragraphs,
 * lists, tables — and the text layer the spelling: PP-OCR breaks words at
 * ligatures ("waff e" for "waffle", "fl ight" for "flight"), which a PDF set
 * in a font with ligatures is full of. A run of up to three read pieces that
 * is one or two letters from a word of the page's own takes that word.
 * Nothing that is not on the page is ever written. Pure.
 */
import type { Box, ListMarker, ReadBlock, ReadPage } from './page-text.js'
import { lineJoint } from './scripts.js'

type TextBlock = Extract<ReadBlock, { kind: 'text' }>

/** Levenshtein distance, stopping once it is over `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      cur.push(v)
      if (v < best) best = v
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length] as number
}

/** The page's words, ligatures unfolded (NFKC: "ﬁ" is "fi"), punctuation kept off. */
export function layerWords(layer: string): Set<string> {
  const words = layer.normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []
  return new Set(words)
}

/** The edits a word of `n` letters may be off by and still be that word. */
const allowed = (n: number) => (n >= 8 ? 2 : n >= 4 ? 1 : 0)

/** One line's words mended against the page's own: see the file's comment. */
export function mendLine(text: string, words: ReadonlySet<string>): string {
  if (words.size === 0) return text
  const tokens = text.split(/\s+/).filter(Boolean)
  const out: string[] = []
  let i = 0
  while (i < tokens.length) {
    let taken = 0
    let replacement = ''
    for (let span = 3; span >= 1 && taken === 0; span--) {
      if (i + span > tokens.length) continue
      const piece = tokens.slice(i, i + span)
      // Punctuation stays as it was read, around the word.
      const joined = piece.join('')
      const lead = /^[^\p{L}\p{N}]*/u.exec(joined)?.[0] ?? ''
      const trail = /[^\p{L}\p{N}]*$/u.exec(joined.slice(lead.length))?.[0] ?? ''
      const core = joined.slice(lead.length, joined.length - trail.length)
      if (core.length < 3) continue
      // A single piece that is already one of the page's words stands.
      if (span === 1 && words.has(core)) break
      let best: string | undefined
      let bestD = Infinity
      for (const w of words) {
        const d = distance(core, w, allowed(w.length))
        if (d <= allowed(w.length) && d < bestD) {
          best = w
          bestD = d
        }
      }
      // A run of pieces mends only when the pieces were not words of the page in their own right.
      if (best !== undefined && (span === 1 || !piece.every((p) => words.has(p)))) {
        taken = span
        replacement = lead + best + trail
      }
    }
    if (taken > 0) {
      out.push(replacement)
      i += taken
    } else {
      out.push(tokens[i] as string)
      i++
    }
  }
  return out.join(' ')
}

/** A page OCR read, its words mended against the PDF's own text for that page. */
export function mendPage(page: ReadPage, layer: string): ReadPage {
  const words = layerWords(layer)
  if (words.size === 0) return page
  const mend = (t: string) => mendLine(t, words)
  const blocks = page.blocks.map((b): ReadBlock => {
    if (b.kind === 'text') return { ...b, text: mend(b.text) }
    if (b.kind === 'list')
      return { ...b, items: b.items.map((it) => ({ ...it, text: mend(it.text) })) }
    return { ...b, rows: b.rows.map((r) => r.map(mend)) }
  })
  return { ...page, blocks }
}

// A PDF page read from its own text layer (QA 05 #7)

/**
 * One character of a page's text layer, as pdfium reports it. `box` is its
 * loose box (the font's ascent to descent) in points, origin bottom-left:
 * left, top, right, bottom. A character pdfium made up (a line break, a
 * space across a gap) has none. `hidden` is text drawn invisibly: the OCR
 * layer a scanner lays over its picture of the page.
 */
export interface LayerChar {
  char: string
  box?: readonly [number, number, number, number]
  hidden?: boolean
}

export interface LayerPage {
  width: number
  height: number
  chars: LayerChar[]
  /** How much of the page its largest picture covers, 0 to 1. */
  picture?: number
}

/** A page this much a picture is a scan, whatever text is stamped on it (a page number, a mark). */
const SCAN_PICTURE = 0.5

type Boxed = LayerChar & { box: readonly [number, number, number, number] }
const boxed = (c: LayerChar): c is Boxed => c.box !== undefined && c.box[2] !== c.box[0]
const ink = (c: LayerChar) => /\S/u.test(c.char)

/** A glyph with no character behind it: the replacement mark, the private-use area, a control. */
const unmapped = (c: string) => {
  const code = c.codePointAt(0) ?? 0
  const control = code < 0x20 && c !== '\t' && c !== '\n' && c !== '\r'
  // U+FFFD, the private-use area, and the supplementary private-use planes.
  return control || code === 0xfffd || (code >= 0xe000 && code <= 0xf8ff) || code >= 0xf0000
}

/** Too few characters of the layer stand for letters for its words to be trusted. */
const UNMAPPED_SHARE = 0.1

interface Segment {
  text: string
  left: number
  right: number
  top: number
  bottom: number
}
interface Line extends Segment {
  cells: Segment[]
  height: number
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? 0
}

function segmentOf(chars: LayerChar[]): Segment | undefined {
  const own = chars.filter(boxed)
  if (!own.some(ink)) return undefined
  return {
    text: chars
      .map((c) => c.char)
      .join('')
      .replace(/\s+/gu, ' ')
      .trim(),
    left: Math.min(...own.map((c) => c.box[0])),
    right: Math.max(...own.map((c) => c.box[2])),
    top: Math.max(...own.map((c) => c.box[1])),
    bottom: Math.min(...own.map((c) => c.box[3])),
  }
}

/**
 * The layer's lines, each cut into cells where a gap wider than its own
 * height runs between two characters: a table's columns, or a line set in
 * two runs. A line ends at pdfium's break, or where the next character sits
 * on another line.
 */
function linesOf(chars: readonly LayerChar[]): Line[] {
  const rows: LayerChar[][] = [[]]
  let last: Boxed | undefined
  for (const c of chars) {
    if (c.char === '\r' || c.char === '\n') {
      if ((rows.at(-1)?.length ?? 0) > 0) rows.push([])
      last = undefined
      continue
    }
    if (boxed(c) && last && ink(c)) {
      const mid = (c.box[1] + c.box[3]) / 2
      if (mid > last.box[1] || mid < last.box[3]) rows.push([])
    }
    rows.at(-1)?.push(c)
    if (boxed(c) && ink(c)) last = c
  }
  const out: Line[] = []
  for (const row of rows) {
    const height = median(row.filter(boxed).map((c) => c.box[1] - c.box[3]))
    const cells: LayerChar[][] = [[]]
    let prev: Boxed | undefined
    for (const c of row) {
      if (boxed(c) && ink(c)) {
        // Either way along the line: right to left the next box is to the left.
        const gap = prev
          ? Math.max(c.box[0] - prev.box[2], prev.box[0] - c.box[2])
          : Number.NEGATIVE_INFINITY
        if (gap > height) cells.push([])
        prev = c
      }
      cells.at(-1)?.push(c)
    }
    const segments = cells.map(segmentOf).filter((s): s is Segment => s !== undefined)
    const whole = segmentOf(row)
    if (whole && segments.length > 0)
      out.push({ ...whole, text: segments.map((s) => s.text).join(' '), cells: segments, height })
  }
  return out
}

const overlaps = (a: Segment, b: Segment) => a.left < b.right && b.left < a.right

/** Two rows of one table: as many cells, each over the one above. */
const sameColumns = (a: Line, b: Line) =>
  a.cells.length >= 2 &&
  a.cells.length === b.cells.length &&
  a.cells.every((cell, i) => {
    const above = b.cells[i]
    return above !== undefined && overlaps(cell, above)
  })

const ITEM = /^(?:([•◦▪‣●○■□\-–—*])|(\d{1,3}|[a-zA-Z])[.)])\s+(.*)$/u

/** Lines one under the other, close and of one size: one paragraph. */
const continues = (prev: Line, next: Line) => {
  const h = Math.max(prev.height, next.height)
  const gap = prev.bottom - next.top
  return (
    gap > -h / 2 &&
    gap < 0.8 * h &&
    Math.abs(prev.height - next.height) <= 0.15 * h &&
    overlaps(prev, next)
  )
}

/**
 * A word broken with a hyphen at the line's end is one word again; else the
 * lines meet at a space, or at none in a script that spaces no words.
 */
function joined(a: string, b: string): string {
  if (/[\p{Ll}]-$/u.test(a) && /^\p{Ll}/u.test(b)) return a.slice(0, -1) + b
  return a + lineJoint(a, b) + b
}

/**
 * Whether a line led by a number starts an item rather than running on: a
 * wrapped sentence can begin "15. Column…". It does after a line that ended
 * a sentence, or stopped short of the paragraph's right edge.
 */
const startsItem = (text: string, prev: Line, right: number) =>
  /^[•◦▪‣●○■□\-–—*]\s/u.test(text) ||
  (ITEM.test(text) && (/[.:;!?)]$/u.test(prev.text) || prev.right < right - 2 * prev.height))

/**
 * A page's blocks from its own text layer, as `read` reports Vision's:
 * paragraphs (with their line height, so a larger line is a heading and the
 * page's largest its title), lists, and tables where rows' cells line up.
 * Undefined when the page has no layer worth reading: blank, mostly a
 * picture (a scan), a scan whose OCR text is hidden under its picture, or
 * glyphs with no characters behind them. Such a page is read off its picture instead.
 */
export function layerPage(page: LayerPage): ReadPage | undefined {
  if ((page.picture ?? 0) >= SCAN_PICTURE) return undefined
  const marks = page.chars.filter((c) => boxed(c) && ink(c))
  if (marks.length === 0) return undefined
  if (marks.filter((c) => c.hidden).length > marks.length / 2) return undefined
  if (marks.filter((c) => unmapped(c.char)).length > marks.length * UNMAPPED_SHARE) return undefined
  const lines = linesOf(page.chars)
  const norm = (s: Segment): Box => [
    s.left / page.width,
    1 - s.top / page.height,
    (s.right - s.left) / page.width,
    (s.top - s.bottom) / page.height,
  ]
  const union = (ls: Segment[]): Segment => ({
    text: '',
    left: Math.min(...ls.map((l) => l.left)),
    right: Math.max(...ls.map((l) => l.right)),
    top: Math.max(...ls.map((l) => l.top)),
    bottom: Math.min(...ls.map((l) => l.bottom)),
  })
  const blocks: ReadBlock[] = []
  for (let i = 0; i < lines.length; ) {
    const first = lines[i] as Line
    // A table: two rows or more whose cells line up.
    let end = i + 1
    while (end < lines.length && sameColumns(lines[end] as Line, lines[end - 1] as Line)) end++
    if (end - i >= 2 && first.cells.length >= 2) {
      const rows = lines.slice(i, end)
      blocks.push({
        kind: 'table',
        rows: rows.map((r) => r.cells.map((c) => c.text)),
        box: norm(union(rows)),
      })
      i = end
      continue
    }
    // A list: lines led by a bullet or a number, a line indented under one its own.
    const item = ITEM.exec(first.text)
    if (item) {
      const items: Array<{ marker: ListMarker; text: string }> = []
      const used: Line[] = []
      let j = i
      for (; j < lines.length; j++) {
        const l = lines[j] as Line
        const m = ITEM.exec(l.text)
        if (m) {
          const marker: ListMarker = m[1]
            ? m[1] === '-' || m[1] === '–' || m[1] === '—'
              ? 'hyphen'
              : 'bullet'
            : /\d/.test(m[2] ?? '')
              ? 'decimal'
              : /[a-z]/.test(m[2] ?? '')
                ? 'lowercase'
                : 'uppercase'
          items.push({ marker, text: m[3] ?? '' })
        } else if (used.length > 0 && l.left > first.left && continues(used.at(-1) as Line, l)) {
          const at = items.at(-1)
          if (at) at.text = joined(at.text, l.text)
        } else break
        used.push(l)
      }
      blocks.push({ kind: 'list', items, box: norm(union(used)) })
      i = j
      continue
    }
    // A paragraph: lines that run on, close under each other and of one size.
    const own = [first]
    let text = first.text
    let j = i + 1
    while (j < lines.length) {
      const l = lines[j] as Line
      const prev = own.at(-1) as Line
      const right = Math.max(...own.map((o) => o.right))
      if (!continues(prev, l) || startsItem(l.text, prev, right) || l.cells.length > 1) break
      if (sameColumns(lines[j + 1] ?? l, l) && j + 1 < lines.length) break
      text = joined(text, l.text)
      own.push(l)
      j++
    }
    blocks.push({
      kind: 'text',
      text,
      title: false,
      lines: own.length,
      lineHeight: median(own.map((l) => l.height)) / page.height,
      box: norm(union(own)),
    })
    i = j
  }
  // The page's title: its one largest line, standing alone.
  const texts = blocks.filter((b): b is TextBlock => b.kind === 'text')
  const top = Math.max(...texts.map((b) => b.lineHeight))
  const tops = texts.filter((b) => b.lineHeight === top)
  const rest = texts.filter((b) => b.lineHeight !== top)
  const title = tops[0]
  if (
    tops.length === 1 &&
    title &&
    title.lines === 1 &&
    rest.every((b) => b.lineHeight * 1.05 < top)
  )
    title.title = true
  return { blocks }
}
