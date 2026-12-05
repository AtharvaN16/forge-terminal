/**
 * Video links, round two (2026-12-04): the user moved Download into edit
 * ("it does not fit anywhere else"). Edit's list gains Download as its first
 * row, only for a link; convert goes back to changing the format only.
 *
 * Round one (scripts/video-links-mockup.ts, frozen): paste a video link from
 * any site in any mode, and it becomes a video like a dropped one. Told as one story: the idea, where it lives, what
 * works on a link, the journeys (as it is, compress, edit, first time,
 * signed in), then words to approve.
 *
 * Every screen is the real app (scripts/video-links-capture.tsx), with the
 * link's words written over it in the cells' own styles.
 *
 *   npx tsx scripts/video-links-mockup-r2.ts   → mockups/video-links-2026-12-round2.html
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { DARK } from '../src/shell/theme.js'
import { feedbackPage, type PageConcept } from './feedback-page.js'
import { type Cell, type Grid, termHtml } from './term-cells.js'

type Raw = { ch: string; fg: string | null; bg: string | null; b: boolean }
const frames = JSON.parse(
  readFileSync(new URL('./video-links-frames.json', import.meta.url), 'utf8'),
) as Record<string, Raw[][]>

const W = 80
/** A frame's cells, 24 rows (Save as draws one extra blank: dropped above the rule). */
const G = (k: string): Grid => {
  const g = (frames[k] as Raw[][]).map((r) =>
    r.map((c) => ({ ch: c.ch, fg: c.fg ?? undefined, bg: c.bg ?? undefined, b: c.b })),
  )
  while (g.length > 24) g.splice(g.length - 3, 1)
  return g
}

const FG = '#e7e7e7'
const DIM = '#b0b0b0'
const CANVAS = '#1e1e1e'
const ACCENT = '#55c7d9'
const INK = '#0c1d22'
const ERR = '#e8796d'
const ERR_BG = '#2e2020'
const FIELD = '#242424'

const text = (g: Grid, r: number) => (g[r] as Cell[]).map((c) => c.ch).join('')
const rowOf = (g: Grid, find: string, from = 0) => {
  for (let r = from; r < g.length; r++) if (text(g, r).includes(find)) return r
  throw new Error(`no row has ${JSON.stringify(find)}`)
}

/**
 * `find` replaced by `repl` (padded with spaces to `find`'s length when
 * shorter). Letters take the style of `find`'s first letter unless `style`
 * says; spaces keep the fill under them.
 */
function sub(
  g: Grid,
  find: string,
  repl: string,
  style?: { fg?: string; bg?: string; b?: boolean },
  from = 0,
): void {
  const r = rowOf(g, find, from)
  const row = g[r] as Cell[]
  const at = [...text(g, r)].join('').indexOf(find)
  const first = row[
    at +
      Math.max(
        0,
        [...find].findIndex((ch) => ch !== ' '),
      )
  ] as Cell
  const s = { fg: first.fg, bg: first.bg, b: first.b, ...style }
  const chars = [...repl.padEnd([...find].length, ' ')]
  chars.forEach((ch, i) => {
    const under = row[at + i]
    if (!under) return
    row[at + i] =
      ch === ' '
        ? { ch, bg: style?.bg ?? under.bg }
        : { ch, fg: s.fg, bg: s.bg ?? under.bg, b: s.b }
  })
}

/** Cells `from`–`to` of row `r` blanked on `bg`. */
function blank(g: Grid, r: number, from: number, to: number, bg?: string): void {
  const row = g[r] as Cell[]
  for (let i = from; i < to; i++) row[i] = { ch: ' ', bg: bg ?? row[i]?.bg }
}
type Seg = [string, string?, string?, boolean?]
function put(g: Grid, r: number, at: number, segs: Seg[]): void {
  const row = g[r] as Cell[]
  let i = at
  for (const [t, fg, bg, b] of segs)
    for (const ch of t) {
      const under = row[i]
      if (under)
        row[i] = ch === ' ' && !bg ? { ch, bg: under.bg } : { ch, fg, bg: bg ?? under.bg, b: !!b }
      i++
    }
}
const len = (segs: Seg[]) => segs.reduce((n, [t]) => n + [...t].length, 0)

/* ------------------------------------------------------------ the trail */

/** Each column's hatch colour on a mode's header, read off a mostly hatched row. */
function gradient(k: string): string[] {
  const row = G(k)[1] as Cell[]
  const out: string[] = []
  let last = ACCENT
  for (let i = 0; i < W; i++) {
    if (row[i]?.ch === '╱' && row[i]?.fg) last = row[i]?.fg as string
    out[i] = last
  }
  // Columns under words take the next hatch's colour.
  let next = last
  for (let i = W - 1; i >= 0; i--) {
    if (row[i]?.ch === '╱' && row[i]?.fg) next = row[i]?.fg as string
    else if (row[i]?.ch !== '╱') out[i] = next
  }
  return out
}

/** The header's trail redrawn: the mode pill kept, then hatching, the chips, the screen's name. */
function trail(g: Grid, hatchFrom: string, chips: string[], last: string): void {
  const grad = gradient(hatchFrom)
  const row = g[1] as Cell[]
  const pillEnd = row.findIndex((c, i) => i > 4 && c.bg !== row[5]?.bg)
  const segs: Seg[] = []
  for (const c of chips) segs.push([' '], [c, DIM], [' '], ['╱'])
  segs.push([' '], [last, FG, undefined, true], [' '])
  const end = 74
  const start = end - len(segs)
  for (let i = pillEnd; i < 76; i++) row[i] = { ch: '╱', fg: grad[i], bg: CANVAS }
  let i = start
  for (const [t, fg, , b] of segs)
    for (const ch of t) {
      row[i] = ch === '╱' ? { ch, fg: grad[i], bg: CANVAS } : { ch, fg, bg: CANVAS, b: !!b }
      i++
    }
}

/* ------------------------------------------------------------ the card */

const URL_IG = 'instagram.com/reel/C9xKq2LsT4e'
const TITLE = 'Morning run in Lisbon'
const FACTS = 'natgeo · 0:42 · 1280×720 · 39.7 MB'

/** The file card turned into a link's: the site as its tag, the title, the facts. */
function linkCard(g: Grid, name = TITLE, facts = FACTS, site = 'Instagram'): void {
  const top = rowOf(g, '╭─ MP4')
  const at = text(g, top).indexOf('╭─ MP4') + 2
  const tag = (g[top] as Cell[])[at + 1] as Cell
  put(g, top, at, [[' '], [site, tag.fg, tag.bg, true], [' ']])
  sub(g, 'Morning run in Lisbon.mp4', name, { b: true, fg: FG }, top)
  sub(g, '0:42 · 1280×720 · 30 fps · 39.7 MB', facts, { fg: DIM, b: false }, top)
}

/** Field chip at the field's right end: ↵ and its word on the mode colour. */
function chip(g: Grid, r: number, word: string, colour = ACCENT): void {
  const row = g[r] as Cell[]
  for (let i = 40; i < 76; i++) if (row[i]?.bg === colour) row[i] = { ch: ' ', bg: FIELD }
  const segs: Seg[] = [
    [' ', undefined, colour],
    ['↵', INK, colour, true],
    [' ', undefined, colour],
    [word, INK, colour, true],
    [' ', undefined, colour],
  ]
  put(g, r, 74 - len(segs), segs)
}

/** The key row's left keys, redrawn whole; the foot on the right is kept. */
function leftKeys(g: Grid, keys: Array<[string, string]>): void {
  const CAP = '#333333'
  blank(g, 23, 4, 46, CANVAS)
  let at = 4
  for (const [k, w] of keys) {
    put(g, 23, at, [
      [' ', undefined, CAP],
      [k, FG, CAP, true],
      [' ', undefined, CAP],
      [` ${w}`, DIM],
    ])
    at += [...k].length + 2 + 1 + [...w].length + 2
  }
}

/* --------------------------------------------------------------- screens */

/** Home, convert: a link just pasted, being looked up. */
function looking(): Grid {
  const g = G('convertStaged')
  linkCard(g, `https://www.${URL_IG}/`, 'Looking up the link ···')
  sub(g, 'drop more, or type a path', 'or paste another link')
  blank(g, 16, 40, 76, FIELD)
  // Nothing for ↵ to do yet: the key row keeps only esc.
  leftKeys(g, [['esc', 'clear']])
  return g
}

/** Home in `k`'s mode: the link's video, looked up. */
function ready(k = 'convertStaged'): Grid {
  const g = G(k)
  linkCard(g)
  sub(g, 'drop more, or type a path', 'or paste another link')
  return g
}

/** Convert to, as for any MP4: changing the format only. */
function convertTo(): Grid {
  const g = G('convertTo')
  linkCard(g)
  return g
}

/** `from`'s colours swapped for `to`'s, wherever the same cell differs between two frames. */
function recolour(g: Grid, from: Grid, to: Grid, at: Array<[number, number]>): void {
  const map = new Map<string, string>()
  for (const [r, c] of at) {
    const a = (from[r] as Cell[])[c] as Cell
    const b = (to[r] as Cell[])[c] as Cell
    if (a.fg && b.fg) map.set(a.fg, b.fg)
    if (a.bg && b.bg) map.set(a.bg, b.bg)
  }
  for (const row of g)
    for (const cell of row) {
      if (cell.fg && map.has(cell.fg)) cell.fg = map.get(cell.fg)
      if (cell.bg && map.has(cell.bg)) cell.bg = map.get(cell.bg)
    }
}

/** Edit's list for a link: Download first, on its own, then the list as it is. */
function editList(): Grid {
  const g = G('editPicker')
  linkCard(g)
  const top = rowOf(g, '❯ Trim')
  const gap = rowOf(g, '│', top + 1)
  const blankRow = (() => {
    for (let r = top; r < 22; r++) if (text(g, r).trim() === '│') return r
    return gap
  })()
  const copy = (r: number) => (g[r] as Cell[]).map((c) => ({ ...c }))
  const empty = copy(blankRow)
  const selected = copy(top)
  const plain = copy(top + 1)
  // The list moves down two rows: Download, then a blank row.
  for (let r = 20; r >= top + 2; r--) g[r] = copy(r - 2)
  g[top] = selected
  g[top + 1] = empty.map((c) => ({ ...c }))
  g[top + 2] = plain
  sub(g, '❯ Trim', '❯ Download', undefined, top)
  sub(g, '  Mute', '  Trim', undefined, top + 2)
  // The explainers wait for words you approve: the right column stays empty.
  const bar = text(g, blankRow + 2).indexOf('│')
  for (let r = top; r <= 20; r++) blank(g, r, bar + 1, 76, CANVAS)
  return g
}

/** Save as in edit: the title for its name, no Same location (a link has none). */
function saveAs(): Grid {
  const g = G('editSave')
  trail(g, 'editPicker', ['Download'], 'Save as')
  linkCard(g)
  sub(g, 'Morning run in Lisbon-ro…', TITLE)
  const r = rowOf(g, 'Same location')
  for (let i = r; i < r + 2; i++) g[i] = (g[i + 1] as Cell[]).map((c) => ({ ...c }))
  g[r + 2] = (g[r + 3] as Cell[]).map((c) => ({ ...c }))
  return g
}

/** Working in edit: the video still coming, in real bytes. */
function downloading(): Grid {
  const g = G('editWorking')
  trail(g, 'editPicker', [`${TITLE}.mp4`], 'Downloading')
  linkCard(g)
  sub(g, 'Rotating', 'Downloading')
  const r = rowOf(g, '0:05 of 0:42')
  const row = g[r] as Cell[]
  const on = row.find((c) => c.ch === '█')?.fg ?? ACCENT
  for (let i = 6; i < 36; i++) row[i] = { ch: '█', fg: i < 15 ? on : '#2e2e2e', bg: CANVAS }
  sub(g, '0:05 of 0:42', '12.4 of 39.7 MB')
  return g
}

/** Done in edit: the download saved; c compress it, as any video's Done offers. */
function done(): Grid {
  const g = G('done')
  const convert = G('done')
  const edit = G('editDone')
  recolour(g, convert, edit, [
    [10, 5],
    [10, 6],
    [7, 70],
    [19, 72],
    [19, 74],
  ])
  g[1] = (edit[1] as Cell[]).map((c) => ({ ...c }))
  trail(g, 'editPicker', [`${TITLE}.mp4`], 'Done')
  g[23] = (edit[23] as Cell[]).map((c) => ({ ...c }))
  sub(g, 'MP4 → HEVC', 'MP4       ')
  sub(g, '22.1 MB saved · 56% smaller', '')
  sub(g, 'now 17.7 MB', '39.7 MB    ')
  sub(g, 'was 39.7 MB', '')
  return g
}

/** Compress's method, on the link's video. */
function compressMethod(): Grid {
  const g = G('compressMethod')
  linkCard(g)
  return g
}

/** Home, first time: yt-dlp and ffmpeg missing, said in the field. */
function needs(): Grid {
  const g = G('convertStaged')
  linkCard(g, `https://www.${URL_IG}/`, '')
  // The card loses its facts row, as transcribe's does.
  const r = rowOf(g, '╰──')
  g[r - 1] = (g[r] as Cell[]).map((c) => ({ ...c }))
  g[r] = (g[r + 1] as Cell[]).map((c) => ({ ...c }))
  blank(g, 16, 6, 76, FIELD)
  put(g, 16, 6, [
    ['›', ACCENT, FIELD, true],
    [' '],
    ['Video links need yt-dlp and ffmpeg · 62.0 MB download', DIM],
  ])
  chip(g, 16, 'install')
  leftKeys(g, [
    ['↵', 'install'],
    ['esc', 'clear'],
  ])
  return g
}

/** Home: Instagram wants a login. One tinted row, the way on in the field's chip. */
function signIn(browser: 'Chrome' | 'Safari'): Grid {
  const g = G('convertStaged')
  linkCard(g, `https://www.${URL_IG}/`, '')
  const r = rowOf(g, '╰──')
  g[r - 1] = (g[r] as Cell[]).map((c) => ({ ...c }))
  g[r] = (g[r + 1] as Cell[]).map((c) => ({ ...c }))
  sub(g, 'drop more, or type a path', 'or paste another link')
  const refusal: [string, string, string] =
    browser === 'Chrome'
      ? ['Cannot get this video', 'Instagram wants you signed in.', 'use Chrome’s sign-in']
      : ['Cannot use Safari’s sign-in', 'Terminal needs Full Disk Access.', 'open Settings']
  chip(g, 16, refusal[2])
  blank(g, 19, 4, 76, ERR_BG)
  put(g, 19, 5, [[refusal[0], ERR, ERR_BG, true], ['   '], [refusal[1], FG, ERR_BG]])
  leftKeys(g, [
    ['↵', refusal[2]],
    ['esc', 'clear'],
  ])
  return g
}

/* ------------------------------------------------------------------ page */

const small = (g: Grid) => termHtml(DARK, g).replace('class="t"', 'class="t sm"')
const card = (n: string, name: string, g: Grid, keysText: string) =>
  `<figure class="st"><figcaption><span class="n">${n}</span>${name}</figcaption>${small(g)}<div class="k">${keysText}</div></figure>`
const arrow = '<div class="ar">→</div>'
const lane = (label: string, ...cards: string[]) =>
  `<div class="lane">${label ? `<div class="ll">${label}</div>` : ''}<div class="row">${cards.join(arrow)}</div></div>`

const yes = '<td class="y">✓</td>'
const no = '<td class="x">—</td>'
const works = `
<table class="works">
<tr><th>Mode</th><th>On a link</th><th>What you can do</th></tr>
<tr><td>1 convert</td>${yes}<td>HEVC · WebM · GIF · MP3 · M4A · WAV</td></tr>
<tr><td>2 compress</td>${yes}<td>By quality · To a target size (e.g. under 25 MB for Discord)</td></tr>
<tr><td>3 pdf</td>${no}<td>Not a document</td></tr>
<tr><td>4 edit</td>${yes}<td><b>Download</b> (links only, first) · Trim · Mute · Extract audio · Clean up audio · Speed · Resize · Rotate · Crop to shape</td></tr>
<tr><td>5 transcribe</td>${yes}<td>Transcript or notes, as today, now from any site, not only YouTube</td></tr>
<tr><td>6 colour</td>${no}<td>Takes pictures, refused like a dropped video</td></tr>
<tr><td>CLI · MCP</td>${yes}<td><code>forge "https://…" --to gif</code>, <code>forge compress "https://…" --max 25MB</code>: a link anywhere a file goes</td></tr>
</table>`

const story = `
<div class="sec"><h2><span class="sn">1</span>The idea</h2>
<ul class="rules">
<li><b>A link is a video that hasn’t arrived yet.</b> Paste it on home in any mode and it works like a dropped video.</li>
<li><b>Download lives in edit,</b> as the first row of edit’s list, shown only for a link. Convert, compress and transcribe do their own job, and only the result is saved.</li>
<li><b>It downloads while you choose.</b> If it hasn’t finished by the time you confirm, the working screen shows “Downloading” first, in real bytes.</li>
</ul>
</div>

<div class="sec"><h2><span class="sn">2</span>Where it lives</h2>
<p class="lead">Home’s field, every mode. The card is the one transcribe shows for YouTube today, with the site as its tag.</p>
${lane('', card('1', 'Pasted: looking it up', looking(), 'esc clear'), card('2', 'Looked up: ready', ready('editStaged'), '↵ edit · esc clear'))}
</div>

<div class="sec"><h2><span class="sn">3</span>What works on a link</h2>
<p class="lead">Whatever works on a dropped video. Sites: everything yt-dlp reads, including Instagram, TikTok, X, YouTube, Vimeo, Reddit and Facebook.</p>
${works}
</div>

<div class="sec"><h2><span class="sn">4</span>Journey 1: download it</h2>
<p class="lead">Edit mode. Download is the first row, on its own above Trim. It saves the video as the site sends it, nothing re-encoded.</p>
${lane('', card('1', 'Ready on home', ready('editStaged'), '↵ edit'), card('2', 'Download, first in edit', editList(), '↵ confirm'), card('3', 'Save as: named after the title', saveAs(), '↵ save'))}
${lane('', card('4', 'Still coming (only if it is)', downloading(), 'esc stop'), card('5', 'Done', done(), 'o open · f finder · c compress it · ↵ Home'))}
</div>

<div class="sec"><h2><span class="sn">5</span>Journey 2: change the format, or make it smaller</h2>
<p class="lead">Convert and compress go straight to their own screens, the same as for any dropped video. Edit’s other rows (Trim, Mute…) work the same way.</p>
${lane('Convert', card('1', 'Ready on home', ready(), '↵ convert'), card('2', 'Convert to, as for any MP4', convertTo(), '↵ confirm'))}
${lane('Compress', card('1', 'Ready on home', ready('compressStaged'), '↵ compress'), card('2', 'Method, as for any video', compressMethod(), '↵ confirm'))}
</div>

<div class="sec"><h2><span class="sn">6</span>Journey 3: the first link</h2>
<p class="lead">No yt-dlp yet: said in the field, as transcribe does today. ffmpeg comes too, because full quality needs it to join picture and sound. Your own copies count, and nothing is offered for them.</p>
${lane('', card('1', 'Needs the tools', needs(), '↵ install'))}
</div>

<div class="sec"><h2><span class="sn">7</span>Journey 4: a site that wants you signed in</h2>
<p class="lead">Mostly Instagram. Forge borrows your browser’s sign-in (your default browser) and remembers it for that site only.</p>
${lane('Chrome, Arc, Firefox, Brave, Edge', card('1', 'Wants you signed in', signIn('Chrome'), '↵ use Chrome’s sign-in · then macOS asks for your password once'))}
${lane('Safari', card('1', 'Safari needs one more permission', signIn('Safari'), '↵ opens Privacy → Full Disk Access · then paste the link again'))}
</div>

<div class="sec"><h2><span class="sn">8</span>Calls I made</h2>
<ul class="rules">
<li><b>Download saves an MP4 that plays on any Mac</b>: the best H.264 the site has, with AAC sound. YouTube’s 4K exists only in other codecs, so Download stops at 1080p there; convert to HEVC for more.</li>
<li><b>Download shows only for a link.</b> A dropped file has nothing to download, so its edit list is as it is today.</li>
<li><b>Name:</b> the title, cut before the first hashtag, at most 60 characters. If there’s no title: <code>uploader – id</code>.</li>
<li><b>Saved to</b> your usual Save to place. “Same location” is hidden, because a link has none.</li>
<li><b>One video per link.</b> Playlists, and Instagram posts with several videos, are refused, as transcribe does today. Photo-only posts: “No video in this post.”</li>
<li><b>Live streams</b> are refused. Private, removed and age-restricted videos get the refusals transcribe already has.</li>
<li><b>The extension</b> “YouTube links” becomes “Video links”. On Windows and Linux, Forge has no ffmpeg to offer, so the row shows how to get it, as video does today.</li>
<li><b>Done after a video</b> has no “continue editing” today (that exists for pictures). Adding it for video is a separate job, not part of this.</li>
</ul>
<h3 class="wt">Words to approve</h3>
<p class="words">Download (edit’s first row) · its explainer on the right, left empty until you approve one; I’d suggest “Saves the video as the site sends it.” · Looking up the link · or paste another link · Downloading · Video links need yt-dlp and ffmpeg · 62.0 MB download · ↵ install · Cannot get this video · Instagram wants you signed in. · ↵ use Chrome’s sign-in · Cannot use Safari’s sign-in · Terminal needs Full Disk Access. · ↵ open Settings · drop zone’s line: “Images · Video · Audio · Documents · Links”</p>
</div>

<h2 class="vh">Your verdicts</h2>
<style>
.sec{margin:40px 0 0;padding:26px 0 0;border-top:1px solid #23252c}
.sec h2{display:flex;align-items:center;gap:12px;margin:0 0 6px;font-size:22px;padding-top:0;border-top:0}
.sec .sn{display:inline-flex;width:30px;height:30px;border-radius:15px;background:#55c7d9;color:#0c1d22;align-items:center;justify-content:center;font-size:15px;font-weight:700}
.sec .lead{color:#a9aebb;margin:0 0 18px;font-size:15px;max-width:1000px}
.t.sm{font-size:11px;padding:10px 12px}
.t.sm .r{height:14px}
.t.sm .r > span{height:14px;line-height:14px}
.lane{margin:0 0 22px}
.lane .ll{font:700 13px -apple-system,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#55c7d9;margin:0 0 10px}
.lane .row{display:flex;flex-wrap:wrap;align-items:flex-start;gap:14px;padding-bottom:4px}
.ar{align-self:center;font-size:24px;color:#4a4f5a}
.st{margin:0;display:flex;flex-direction:column;gap:7px;flex:none}
.st figcaption{font:600 14px -apple-system,sans-serif;color:#e2e4ea;display:flex;align-items:center;gap:8px}
.st .n{display:inline-flex;width:22px;height:22px;border-radius:11px;background:#2a2d35;align-items:center;justify-content:center;font-size:12px}
.st .k{font:12.5px ui-monospace,Menlo,monospace;color:#8f94a1;max-width:560px}
.rules{font-size:15px;line-height:1.7;color:#d6d9e0;margin:0;max-width:1000px}
.rules li{margin:0 0 6px}
.works{border-collapse:collapse;font-size:15px;max-width:1000px}
.works th{text-align:left;color:#8f94a1;font-weight:600;font-size:13px;letter-spacing:.04em;text-transform:uppercase;padding:6px 16px 6px 0;border-bottom:1px solid #2c2f37}
.works td{padding:8px 16px 8px 0;border-bottom:1px solid #1d1f25;color:#d6d9e0;vertical-align:top}
.works td:first-child{font:13.5px ui-monospace,Menlo,monospace;white-space:nowrap}
.works .y{color:#6fcf7f;font-weight:700}
.works .x{color:#5a5f6a}
.wt{margin:22px 0 6px;font-size:15px}
.words{color:#a9aebb;font-size:14px;line-height:1.7;margin:0;max-width:1000px}
.vh{margin:56px 0 0;padding-top:26px;border-top:1px solid #23252c}
</style>`

const concepts: PageConcept[] = [
  {
    id: 'V1',
    name: 'A link works like a dropped video',
    idea: 'Sections 1–3: paste in any mode, the card, what works on it.',
    html: small(ready()),
  },
  {
    id: 'V5',
    name: 'Edit: Download, first in the list',
    idea: 'Journey 1: Download on its own above Trim, only for a link.',
    html: small(editList()),
  },
  {
    id: 'V3',
    name: 'First link: yt-dlp + ffmpeg together',
    idea: 'Journey 3: one install for both, said in the field.',
    html: small(needs()),
  },
  {
    id: 'V4',
    name: 'Sign-in: borrow your browser’s',
    idea: 'Journey 4: one tinted row, the way on in the field’s chip.',
    html: small(signIn('Chrome')),
  },
]

writeFileSync(
  'mockups/video-links-2026-12-round2.html',
  feedbackPage({
    page: 'video-links-2026-12-round2',
    title: 'Forge · video links, round 2',
    heading: 'Video links: paste a link, get the video',
    lede: 'A video link from any site works like a dropped video, in every mode. Eight short sections, top to bottom.',
    before: story,
    concepts,
    compact: true,
  }),
)
console.log('wrote mockups/video-links-2026-12-round2.html')
if (process.env.DUMP)
  for (const g of [
    looking(),
    editList(),
    saveAs(),
    downloading(),
    done(),
    needs(),
    signIn('Chrome'),
    signIn('Safari'),
  ])
    console.log(`${g.map((r) => r.map((c) => c.ch).join('')).join('\n')}\n${'='.repeat(W)}`)
