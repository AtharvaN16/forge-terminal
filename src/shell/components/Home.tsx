import chalk from 'chalk'
import { Box } from 'ink'
import {
  cloneElement,
  isValidElement,
  memo,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from 'react'
import stringWidth from 'string-width'
import { SPINNER_FRAMES } from '../../cli/spinner.js'
import { COLOUR_CARD_KEYS, COLOUR_SAMPLES, choiceCards } from '../colour/colour-art.js'
import { windowOver } from '../colour/system-art.js'
import {
  askRows,
  backgroundGroups,
  brandIntro,
  brandRows,
  DROP_RING_MS,
  folderCardOnDots,
  formatRows,
  HOME_MARGIN,
  INTRO_MS,
  MODE_DROP_TITLES,
  MODE_FORMATS,
  MODE_KINDS,
  MODE_NOTES,
  menuHintRow,
  mergeRuns,
  type Row,
  type Run,
  type SuggestionItem,
  searchingRows,
  stagedCardRows,
  stagedListRows,
  suggestionRows,
  surfaceRows,
  tabRows,
  underRow,
  WORDMARK3,
} from '../home-art.js'
import {
  blendRows,
  easeOut,
  fadedPalette,
  motionEnabled,
  useBlendedRows,
  useElapsed,
  useElapsedFrames,
  useTween,
} from '../motion.js'
import { keyIsDown } from '../pressed-key.js'
import type { StagedView, UnderField } from '../stage.js'
import { Text } from '../Text.js'
import { ThemeProvider, useTheme } from '../ThemeContext.js'
import { colourProp, MODE_KEYS, type ShellMode } from '../theme.js'
import { useAwake } from '../useAwake.js'
import { useKeys } from '../useKeys.js'
import { folderCardLines } from '../watch-art.js'
import { middleEllipsis } from '../width.js'

/**
 * The home screen (mockups/flow-parts-2026-10.html, tab 3): the brand band,
 * the drop zone block, the field on its own line, whatever the field has to
 * offer in a list below it, and the keys on the last row under a rule.
 *
 * It fills the terminal's height exactly, so the keys sit on the bottom row
 * and Ink draws it as a full screen — no line below it, no scrolling. What a
 * shorter terminal gives up, in order, is the size of the drop surface, the
 * brand, and then the drop surface itself (`homeLayout`).
 */

/** Rows that are always there: a blank top row, the tabs, the field's shelf (three rows) and the keys. */
const BASE = 7
/** The brand band and the blank row under it. */
const BRAND = 4
/** The list's blank first row, three entries and the rule above the keys. */
const LIST_MIN = 5
const SURFACE_MAX = 8
const SURFACE_MIN = 4

export interface HomeLayout {
  brand: boolean
  /** Rows of drop surface; 0 when there is no room for one. */
  surface: number
  /** Rows between the field and the keys. */
  list: number
}

/**
 * `noteRows`: a note under the field that the list must hold (a failed run's
 * E5 panel), with its blank row above, the "/ menu" row and the rule below;
 * the drop surface gives up what the list lacks for it.
 */
export function homeLayout(width: number, height: number, noteRows = 0): HomeLayout {
  const listMin = Math.max(LIST_MIN, noteRows > 0 ? noteRows + 3 : 0)
  const word = WORDMARK3[0]?.length ?? 0
  const brandFits = width - HOME_MARGIN * 2 - word - 3 >= 2
  if (brandFits) {
    const surface = Math.min(SURFACE_MAX, height - BASE - BRAND - listMin)
    if (surface >= SURFACE_MIN)
      return { brand: true, surface, list: height - BASE - BRAND - surface }
  }
  const surface = Math.min(SURFACE_MAX, height - BASE - listMin)
  if (surface >= SURFACE_MIN) return { brand: false, surface, list: height - BASE - surface }
  return { brand: false, surface: 0, list: Math.max(0, height - BASE) }
}

/** The most rows notes under home's field may take: all but the screen's own, the drop surface given up. */
export const homeNoteRoom = (height: number): number => Math.max(0, height - BASE - 3)

type Pair = [string, string]
export interface KeySet {
  main: Pair[]
  foot: Pair[]
}

/**
 * The mode keys on an empty field: the digits and ←→, which step through the
 * modes in tab order (decided 2026-10-13). Said on the key row because a key
 * nobody is told about is a key nobody uses.
 */
const MODE_ARROWS = `${MODE_KEYS} ←→`

/**
 * The key row for the home screen's state. Only keys that do something right
 * now: Tab and the arrows appear with completions to act on, not before.
 */
export function homeKeys({
  typing,
  completions,
  colour = false,
  staged,
  formats = false,
  asking = false,
}: {
  typing: boolean
  completions: number
  /** Colour's home: the three cards to choose between, and nothing to send. */
  colour?: boolean
  /** Files are staged: how many, and ↵'s word for them (`stagedVerb`); null when ↵ does nothing. */
  staged?: { count: number; verb: string | null } | undefined
  /** Tab lists the supported formats here: a bare home in a mode that has a list. */
  formats?: boolean
  /** The drop area asks whether to search the Mac by name: ↵ yes, esc not now. */
  asking?: boolean
}): KeySet {
  if (asking) {
    return {
      main: [
        ['↵', 'search'],
        ['esc', 'not now'],
      ],
      foot: [['ctrl-c', 'quit']],
    }
  }
  // ↵ is said in the field, "enter send", once something is typed (2026-10-19);
  // an empty field has nothing to send. Typing, esc clear is a key here; with something
  // staged it is on the key row too, beside ↵.
  if (typing && completions > 0) {
    return {
      main: [
        ['esc', 'clear'],
        ['tab', 'complete'],
      ],
      foot: [
        ['↑↓', 'choose'],
        ['ctrl-c', 'quit'],
      ],
    }
  }
  if (typing) {
    return {
      main: [['esc', 'clear']],
      foot: [['ctrl-c', 'quit']],
    }
  }
  if (colour) {
    return {
      main: [[COLOUR_CARD_KEYS.join(' ').toUpperCase(), 'open']],
      foot: [
        [MODE_ARROWS, 'mode'],
        ['ctrl-c', 'quit'],
      ],
    }
  }
  if (staged && staged.count > 0) {
    return {
      main:
        staged.verb === null
          ? [['esc', 'clear']]
          : [
              ['↵', staged.verb],
              ['esc', 'clear'],
            ],
      foot: [
        [MODE_ARROWS, 'mode'],
        ['ctrl-c', 'quit'],
      ],
    }
  }
  // No "/ menu": the tab row says it.
  return {
    main: [],
    foot: [
      ...(formats ? [['tab', 'supported formats'] as Pair] : []),
      [MODE_ARROWS, 'mode'],
      ['ctrl-c', 'quit'],
    ],
  }
}

/**
 * A run's own colour and weight as chalk draws them, for a stretch of runs
 * drawn as one Text; `undefined` for a colour this cannot name the way Ink
 * would, and the row is then drawn a Text a run.
 */
function styled(run: Run): string | undefined {
  const fg = run.fg ?? ''
  let text = run.text
  if (fg.startsWith('#')) text = chalk.hex(fg)(text)
  else if (fg !== '') {
    const named = (chalk as unknown as Record<string, unknown>)[fg]
    if (typeof named !== 'function') return undefined
    text = (named as (t: string) => string)(text)
  }
  return run.bold ? chalk.bold(text) : text
}

/**
 * One drawn row. Never wraps: the art is laid out to the width already.
 *
 * Neighbours on one background are one Text on it, their colours written
 * into its text, rather than a Text each: on the idle home that was about
 * 430 Texts a ripple frame for the dots alone, each one reconciled, squashed
 * and coloured again by Ink (2026-11-19). A run with no colour of its own
 * still takes the row's, and one with no background the Box's, as it did
 * as a Text of its own, so every cell comes out the same.
 */
export const Runs = memo(function Runs({ row }: { row: Row }) {
  const merged = mergeRuns(row)
  const groups = backgroundGroups(merged)
  const texts = groups.map(({ runs }) => runs.map(styled))
  if (texts.some((t) => t.includes(undefined)))
    return (
      <Box flexShrink={0}>
        <Text wrap="truncate">
          {merged.map((run, i) => (
            <Text
              // biome-ignore lint/suspicious/noArrayIndexKey: a row's runs are positional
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
  return (
    <Box flexShrink={0}>
      <Text wrap="truncate">
        {groups.map(({ bg }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a row's stretches are positional
          <Text key={i} backgroundColor={colourProp(bg ?? '')}>
            {texts[i]?.join('')}
          </Text>
        ))}
      </Text>
    </Box>
  )
})

const Gap = () => <Box height={1} flexShrink={0} />

/**
 * Keys as caps on the left — what this screen is for — and everything else as
 * a dim footnote at the right edge (F1, mockup tab 1). A narrow row loses
 * footnote items from its right end; the caps never shrink and the row never
 * wraps.
 */
/**
 * The rule over a key row: margin to margin, the width home's band and drop
 * zone run (2026-10-20 — the home screen's margins are the app's).
 */
export function KeyRule({ width }: { width: number }) {
  const palette = useTheme()
  return (
    <Text color={colourProp(palette.border)}>
      {' '.repeat(HOME_MARGIN)}
      {'─'.repeat(Math.max(0, width - 2 * HOME_MARGIN))}
    </Text>
  )
}

/** The caps and their words, from the row's first column. A pair with no word is its key alone. */
function mainWidth(main: readonly Pair[], lead: number, cap: (key: string) => string): number {
  return main.reduce(
    (n, [key, word], i) =>
      n + (i ? 2 : 0) + stringWidth(cap(key)) + (word ? 1 + stringWidth(word) : 0),
    lead,
  )
}

const footWidthText = (foot: readonly Pair[]) =>
  foot.map(([key, word]) => (word ? `${key} ${word}` : key)).join(' · ')

const isArrows = (key: string) => /^[←→↑↓]+$/.test(key)
const isMode = (key: string) => /^\d–\d$/.test(key)

/**
 * A key row made to fit `width` on one line (B6, 2026-11): whole pairs go, in
 * priority order — the footnote's quit, then its mode keys and anything else
 * in it but esc; then the arrows lose their words; then the screen's own keys
 * from the right. ↵ and esc always stay, with their words. What still does
 * not fit is cut at the window's edge, as before — never wrapped.
 */
export function fitKeys({
  main,
  foot,
  width,
  lead,
  cap,
}: {
  main: readonly Pair[]
  foot: readonly Pair[]
  width: number
  lead: number
  cap: (key: string) => string
}): KeySet {
  let m = [...main]
  let f = [...foot]
  const fits = () =>
    mainWidth(m, lead, cap) + 3 + stringWidth(footWidthText(f)) + HOME_MARGIN <= width
  const dropFoot = (which: (key: string) => boolean) => {
    for (let i = f.length - 1; i >= 0 && !fits(); i--) {
      const pair = f[i]
      if (pair && which(pair[0])) f = f.filter((_, j) => j !== i)
    }
  }
  dropFoot((key) => key === 'ctrl-c')
  dropFoot(isMode)
  dropFoot((key) => key !== 'esc')
  if (!fits()) m = m.map(([key, word]) => (isArrows(key) ? [key, ''] : [key, word]))
  const kept = (key: string) => key === '↵' || key === 'esc'
  for (let i = m.length - 1; i >= 0 && !fits(); i--) {
    const pair = m[i]
    if (pair && !kept(pair[0])) m = m.filter((_, j) => j !== i)
  }
  return { main: m, foot: f }
}

export function KeyRow({
  main,
  foot,
  width,
  lead = HOME_MARGIN,
  pressed,
  on = [],
  off = [],
  note,
}: KeySet & {
  width: number
  /** A mode's standing caveat, in the app's orange (`larger`) at the row's left edge: only on a row with no keys, and dropped where it does not fit. */
  note?: string | undefined
  /**
   * Where the first key's cap starts: on the margin, the column the content
   * above starts on (2026-10-19; it was a cell in, which nothing called for).
   */
  lead?: number
  /** A key just pressed, drawn down for a moment so the press shows (M6b). */
  pressed?: string | undefined
  /**
   * Keys held down while what they opened is showing: Tab, while the supported
   * formats are listed. Drawn as a pressed key is — one look for both
   * (2026-10-20, B): the key alone in the brand's orange, its words as they were.
   */
  on?: readonly string[]
  /** Keys that do nothing right now, greyed: Quality's ↵ where nothing would be written (E3). */
  off?: readonly string[]
}) {
  const palette = useTheme()
  const noColour = process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== ''
  const capped = palette.keycapBg !== '' && !noColour
  const cap = (key: string) => (capped ? ` ${key} ` : `[${key}]`)
  const isDown = (key: string) =>
    !off.includes(key) && (key === pressed || on.includes(key) || keyIsDown(key))

  const fitted = fitKeys({ main, foot, width, lead, cap })
  const left = mainWidth(fitted.main, lead, cap)
  const shown = fitted.foot
  // A footnote item with no word is a sentence on its own.
  const footText = () => footWidthText(shown)
  // The note only on a row with no keys — beside ↵ transcribe it reads as one
  // of them (2026-10-22) — and only where the whole footnote still fits beside
  // it. The footnote ends on the margin, the block's last column.
  const noteWidth = note ? stringWidth(note) : 0
  const said =
    note !== undefined &&
    main.length === 0 &&
    left + noteWidth + 1 + stringWidth(footText()) + HOME_MARGIN <= width
  const gap = Math.max(
    1,
    width - left - (said ? noteWidth : 0) - stringWidth(footText()) - HOME_MARGIN,
  )

  return (
    <Box flexShrink={0}>
      <Text wrap="truncate">
        {' '.repeat(lead)}
        {fitted.main.map(([key, word], i) => (
          <Text key={key}>
            {i ? '  ' : ''}
            <Text
              backgroundColor={capped ? palette.keycapBg : undefined}
              color={colourProp(
                isDown(key)
                  ? palette.brand
                  : off.includes(key)
                    ? palette.border
                    : capped
                      ? (palette.keycapFg ?? palette.fg)
                      : palette.fg,
              )}
              bold={!off.includes(key) || isDown(key)}
              // No fill to colour: without colour the key is reversed instead.
              inverse={!capped && isDown(key)}
            >
              {cap(key)}
            </Text>
            {word ? (
              <Text
                color={colourProp(off.includes(key) ? palette.border : palette.dim)}
              >{` ${word}`}</Text>
            ) : null}
          </Text>
        ))}
        {said ? <Text color={colourProp(palette.larger)}>{note}</Text> : null}
        {' '.repeat(gap)}
        {/* The footnote's keys bright, what they do faded (2026-10-19); an item
            with no word is a sentence, faded whole. */}
        {shown.map(([key, word], i) => (
          <Text key={`${key}${word}`}>
            {i ? <Text color={colourProp(palette.border)}>{' · '}</Text> : null}
            <Text
              color={colourProp(isDown(key) ? palette.brand : word ? palette.fg : palette.border)}
              bold={isDown(key)}
              inverse={!capped && isDown(key)}
            >
              {key}
            </Text>
            {word ? <Text color={colourProp(palette.border)}>{` ${word}`}</Text> : null}
          </Text>
        ))}
      </Text>
    </Box>
  )
}

/** The band's narrowest: wide enough that a short path still reads as a row. */
const BAND_MIN = 34

/**
 * Path completions, as their own list a row clear of the field — never
 * attached to it. The chosen row is the picker's: a band with a `▌` strip in
 * the mode's colour. `rows` is how many entries fit; the window follows the
 * choice.
 */
export function Suggestions({
  items,
  selected,
  width,
  rows = 3,
}: {
  items: string[]
  selected: number
  width: number
  rows?: number
}) {
  const palette = useTheme()
  const indent = ' '.repeat(HOME_MARGIN + 2)
  const room = Math.max(10, width - indent.length * 2)
  const longest = Math.max(0, ...items.map((item) => stringWidth(item)))
  const band = Math.min(room, Math.max(BAND_MIN, longest + 4))
  const visible = Math.max(1, rows)
  const start = Math.min(Math.max(0, selected - visible + 1), Math.max(0, items.length - visible))
  const fill = colourProp(palette.listBand)

  return (
    <Box flexDirection="column" flexShrink={0}>
      <Gap />
      {items.slice(start, start + visible).map((item, i) => {
        const text = middleEllipsis(item, band - 3)
        if (start + i !== selected) {
          return (
            <Text key={item} wrap="truncate">
              {`${indent}  `}
              <Text color={colourProp(palette.dim)}>{text}</Text>
            </Text>
          )
        }
        return (
          <Text key={item} wrap="truncate">
            {indent}
            <Text backgroundColor={fill} color={colourProp(palette.accent)}>
              ▌
            </Text>
            <Text backgroundColor={fill}> </Text>
            <Text backgroundColor={fill} color={colourProp(palette.fg)} bold>
              {text}
            </Text>
            <Text backgroundColor={fill}>
              {' '.repeat(Math.max(0, band - 2 - stringWidth(text)))}
            </Text>
          </Text>
        )
      })}
    </Box>
  )
}

/** How long a mode change takes to fade across home (M1b). */
const MODE_FADE_MS = 200
/** How long the tabs take to come up at launch, from half way through the band (M8b); done before it is. */
const INTRO_TABS_MS = 400

export function Home({
  width,
  height,
  mode,
  typing,
  field,
  list,
  staged,
  under,
  note,
  noteRows,
  keys,
  colourChoice = 0,
  intro = false,
  update,
  formats = false,
  suggest,
  ask,
  searching = false,
  presets,
}: {
  width: number
  height: number
  mode: ShellMode
  /** Something is in the field: the block steps back so the field leads. */
  typing: boolean
  /** The field — a `Prompt` in its `home` variant. */
  field: ReactNode
  /** What sits under the field, given how many entries it has room for. */
  list?: ((rows: number) => ReactNode) | undefined
  /** What is staged: one file draws the card on the surface, several the list. */
  staged?: StagedView | undefined
  /** The row under the field while something is staged: the red left-out line, or a note. */
  under?: UnderField | undefined
  /**
   * A refusal of what was just typed or dropped (an `ErrorLine`), under the
   * field with a blank row above it. It takes its two rows from the list's,
   * and the list is not drawn while it is up.
   */
  note?: ReactNode
  /** The note's height where it may not fit the list as it is (see `homeLayout`). */
  noteRows?: number | undefined
  keys: KeySet
  /** Colour's home: which card is chosen, Extract (0), Scale (1) or Palette (2). */
  colourChoice?: 0 | 1 | 2
  /**
   * The session's first home (M8b): the band draws itself in as it mounts and
   * the tabs fade up under it, once. Any key cuts it short.
   */
  intro?: boolean
  /** A newer Forge (N1): the band's baseline says "/update is available ·" before the version. */
  update?: string | undefined
  /** ? is held: the drop surface lists the supported formats in place of its dots. */
  formats?: boolean
  /** What the field suggests while something is typed: listed on the drop surface (S2). */
  suggest?: { items: readonly SuggestionItem[]; selected: number } | undefined
  /** A question on the drop surface while a name is typed: whether to search the Mac (P2). */
  ask?: { title: string; body: string } | undefined
  /** A name is being looked for: the drop surface says so (L1). */
  searching?: boolean
  /**
   * p presets, open (N5, mockups/presets-ux-2026-10-round10.html): the
   * presets that fit what is staged, in a small window over the drop surface
   * at its right, the chosen one lit.
   */
  presets?:
    | { items: ReadonlyArray<{ name: string; steps: readonly string[] }>; selected: number }
    | undefined
}) {
  const palette = useTheme()
  const layout = homeLayout(width, height, noteRows)
  const art = { width, palette, mode }
  // The drop surface ripples (M1) only while it is all that is on the panel
  // and nothing is typed; anything else holds it still, and it starts again
  // from empty when the panel is bare once more.
  const bare = !staged && !typing && !formats && mode !== 'colour' && layout.surface > 0
  // The tick builds the frame to see whether it changed; the render that
  // follows draws that same frame, so it is built once, not twice.
  const built = useRef<{ key: string; rows: Row[] } | null>(null)
  const surfaceKey = `${width}|${layout.surface}|${palette.name}|${palette.canvas}|${mode}`
  const restingSurface = (ripple: number | undefined) => {
    const key = `${surfaceKey}|${ripple}`
    if (built.current?.key === key) return built.current.rows
    const rows = buildSurface(ripple)
    built.current = { key, rows }
    return rows
  }
  const buildSurface = (ripple: number | undefined) =>
    surfaceRows({
      ...art,
      rows: layout.surface,
      // Never faded for typing (2026-10-19): the drop area
      // keeps its strength whatever is in the field.
      typing: false,
      kinds: MODE_KINDS[mode],
      ...(MODE_DROP_TITLES[mode] ? { title: MODE_DROP_TITLES[mode] } : {}),
      ripple,
    })
  // Left alone for IDLE_FREEZE_MS it holds its frame, and goes on from it at
  // the next key, click, paste or resize.
  const rippling = bare && motionEnabled(palette.name)
  const awake = useAwake(rippling)
  const ripple = useElapsedFrames(
    rippling,
    (at) => JSON.stringify(restingSurface(at)),
    undefined,
    !awake,
  )
  // The searching line's spinner turns while it shows; still where motion is off.
  const spun = useElapsed(typing && searching && motionEnabled(palette.name), 80)
  // A file that has just landed runs one ring through the card's dots (M2a).
  const landed = staged?.folder
    ? staged.fresh > 0
      ? staged.folder.name
      : null
    : staged && staged.files.length === 1 && staged.fresh > 0
      ? (staged.files[0]?.name ?? null)
      : null
  const ringAt = useTween(landed, DROP_RING_MS, { enabled: motionEnabled(palette.name) })
  const ring = landed !== null && ringAt < 1 ? ringAt : undefined
  const panel =
    layout.surface > 0
      ? mode === 'colour' && !typing
        ? choiceCards({
            width,
            palette,
            selected: colourChoice,
            samples: COLOUR_SAMPLES,
            rows: layout.surface,
          })
        : staged?.folder
          ? folderCardOnDots({
              ...art,
              rows: layout.surface,
              ring,
              card: folderCardLines({
                palette,
                mode,
                name: staged.folder.name,
                lines: staged.folder.lines,
                width: width - 2 * HOME_MARGIN - 6,
              }),
            })
          : typing && ask
            ? askRows({ width, palette, rows: layout.surface, ...ask })
            : typing && searching
              ? searchingRows({
                  ...art,
                  rows: layout.surface,
                  glyph:
                    SPINNER_FRAMES[Math.floor((spun ?? 0) / 80) % SPINNER_FRAMES.length] ?? '⠋',
                })
              : typing && suggest && suggest.items.length > 0
                ? suggestionRows({ ...art, rows: layout.surface, ...suggest })
                : formats && !staged && MODE_FORMATS[mode]
                  ? formatRows({
                      ...art,
                      rows: layout.surface,
                      kinds: MODE_FORMATS[mode] ?? [],
                    })
                  : staged && staged.files.length === 1 && staged.files[0]
                    ? stagedCardRows({ ...art, rows: layout.surface, file: staged.files[0], ring })
                    : staged && staged.files.length > 1
                      ? stagedListRows({ ...art, rows: layout.surface, view: staged })
                      : restingSurface(ripple)
      : []

  // p presets: the window over the surface, the surface faded under it.
  const surface = presets && panel.length > 0 ? presetsOver(palette, panel, presets, width) : panel

  // The row under the field. With no room for a panel the staged headline
  // takes it, so what is staged is still said.
  const first = staged?.files[0]
  const headline: Row | null =
    staged && first && layout.surface === 0
      ? [
          { text: ' '.repeat(HOME_MARGIN + 2) },
          staged.folder
            ? { text: staged.folder.name, fg: palette.fg, bold: true }
            : staged.files.length === 1
              ? { text: first.name, fg: palette.fg, bold: true }
              : { text: staged.headline, fg: palette.fg, bold: true },
          staged.files.length === 1
            ? { text: ` · ${first.size}`, fg: palette.dim }
            : { text: `   ${staged.total}`, fg: palette.border },
        ]
      : null
  const below: Row | null = under ? underRow({ width, palette, under }) : headline

  // A mode change fades the band, the tabs and the panel from one mode's
  // colours to the next's (M1b); nothing else that changes here fades.
  const [skipped, setSkipped] = useState(false)
  const introAt =
    INTRO_MS *
    useTween('intro', INTRO_MS, {
      enabled: intro && !skipped && motionEnabled(palette.name),
      onMount: true,
    })
  const introducing = introAt < INTRO_MS
  useKeys(() => setSkipped(true), { isActive: introducing })
  // Still between mode changes: built once, so a ripple tick redraws no band.
  const resting = useMemo(
    () => (layout.brand ? brandRows({ width, palette, mode, update }) : []),
    [layout.brand, width, palette, mode, update],
  )
  const brand = introducing
    ? brandIntro(resting, easeOut(introAt / INTRO_MS) * (width + 8), palette)
    : resting
  const tabsAtRest = useMemo(() => tabRows({ palette, mode }), [palette, mode])
  // The tabs come up out of the background as the band's edge passes them.
  const tabsIn = Math.max(0, Math.min(1, (introAt - INTRO_MS * 0.5) / INTRO_TABS_MS))
  const tabs = introducing
    ? tabsAtRest.map((row) =>
        blendRows([], row, tabsIn, { canvas: palette.canvas, fg: palette.fg }),
      )
    : tabsAtRest
  const faded = useBlendedRows(mode, [...brand, ...tabs, ...surface], MODE_FADE_MS, {
    enabled: motionEnabled(palette.name),
    canvas: palette.canvas,
    fg: palette.fg,
  })
  // Colour's home has no field: going to or from it, the field fades with
  // the panel — out over the first half, in over the second — rather than
  // going or coming at once while the rest is still fading (M1b).
  const fieldless = (m: ShellMode) => m === 'colour' && !typing
  const modes = useRef({ now: mode, before: mode })
  if (modes.current.now !== mode) modes.current = { now: mode, before: modes.current.now }
  const fieldAt = easeOut(useTween(mode, MODE_FADE_MS, { enabled: motionEnabled(palette.name) }))
  const crossing = fieldAt < 1 && fieldless(modes.current.before) !== fieldless(mode)
  const fieldShows = !fieldless(crossing && fieldAt < 0.5 ? modes.current.before : mode)
  // Fading out, it is the field colour's home does not have: shown, not typed into.
  const leaving = crossing && fieldless(mode)
  const fieldNow =
    leaving && isValidElement<{ isActive?: boolean }>(field)
      ? cloneElement(field, { isActive: false })
      : field
  const fieldPalette = crossing
    ? fadedPalette(palette, palette.canvas, Math.abs(1 - 2 * fieldAt))
    : palette

  const shownBrand = faded.slice(0, brand.length)
  const shownTabs = faded.slice(brand.length, brand.length + tabs.length)
  const shownPanel = faded.slice(brand.length + tabs.length)

  return (
    <Box flexDirection="column" width={width} height={height}>
      <Gap />
      {layout.brand ? (
        <>
          {shownBrand.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed rows of art
            <Runs key={`brand${i}`} row={row} />
          ))}
          <Gap />
        </>
      ) : null}
      {shownTabs.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed rows of art
        <Runs key={`tabs${i}`} row={row} />
      ))}
      {shownPanel.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed rows of art
        <Runs key={`surface${i}`} row={row} />
      ))}
      {/* Colour's home has nothing to type until something is: its field
          shows once `/`, `#` or a drop has put text in it. */}
      <Box flexShrink={0}>
        {!fieldShows ? (
          <Box height={3} />
        ) : crossing ? (
          <ThemeProvider palette={fieldPalette}>{fieldNow}</ThemeProvider>
        ) : (
          field
        )}
      </Box>
      {below ? (
        <>
          <Gap />
          <Runs row={below} />
        </>
      ) : null}
      {note ? (
        <>
          <Gap />
          {note}
        </>
      ) : null}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
        {note ? null : list?.(Math.max(1, layout.list - 2 - (below ? 2 : 0)))}
      </Box>
      {/* "/ menu" at the right while the field is empty. Typing — a path or a
          command — the list below the field needs the row. esc clear is on
          the key row, beside ↵. */}
      {typing ? null : (
        <Runs
          row={menuHintRow({
            palette,
            width,
            open: false,
          })}
        />
      )}
      {/* The rule takes the list's last row, so the layout is unchanged. */}
      <KeyRule width={width} />
      <KeyRow
        {...keys}
        width={width}
        on={formats ? ['tab'] : []}
        note={typing ? undefined : MODE_NOTES[mode]}
      />
    </Box>
  )
}

/**
 * The presets that fit what is staged, as a window over the drop surface at
 * its right (N5): each a row — the name, then its steps joined by ─▸ — the
 * chosen one on the band with › in the mode's colour.
 */
function presetsOver(
  palette: ReturnType<typeof useTheme>,
  panel: Row[],
  presets: { items: ReadonlyArray<{ name: string; steps: readonly string[] }>; selected: number },
  columns: number,
): Row[] {
  const W = Math.min(52, columns - 2 * HOME_MARGIN)
  const inner = W - 2
  const lines: Row[] = [
    [],
    ...presets.items.map((p, i): Row => {
      const lit = i === presets.selected
      const bg = lit && palette.panelBand ? palette.panelBand : undefined
      const on = bg ? { bg } : {}
      const steps: Run[] = p.steps.flatMap((t, k): Run[] => [
        ...(k > 0 ? [{ text: ' ─▸ ', fg: lit ? palette.border : palette.faint, ...on }] : []),
        { text: t, fg: lit ? palette.fg : palette.border, bold: lit, ...on },
      ])
      const row: Row = [
        { text: lit ? ' › ' : '   ', fg: palette.accent, bold: true, ...on },
        { text: p.name.padEnd(12), fg: palette.fg, bold: lit, ...on },
        ...steps,
      ]
      const used = row.reduce((n, r) => n + stringWidth(r.text), 0)
      return [...row, { text: ' '.repeat(Math.max(0, inner - used)), ...on }]
    }),
    [],
  ]
  return windowOver(palette, panel, {
    title: 'Presets',
    lines,
    width: W,
    columns,
    top: Math.max(0, panel.length - lines.length - 2),
    left: columns - HOME_MARGIN - W,
  }).slice(0, panel.length)
}
