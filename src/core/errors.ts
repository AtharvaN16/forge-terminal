import { dirname } from 'node:path'
import { displayName } from '../utils/display-path.js'
import { browserName, type SignInBrowser } from './browsers.js'
import { FORMATS } from './formats.js'
import type { Size } from './size.js'
import type { FormatId, Job, SourceInfo } from './types.js'
import { formatBytes } from './units.js'

export type ErrorCode =
  | 'file-not-found'
  | 'not-a-file'
  | 'permission-denied'
  | 'unsupported-source'
  | 'heic-decoder-unavailable'
  | 'raw-decoder-unavailable'
  | 'unsupported-compress'
  | 'unsupported-pdf'
  | 'unsupported-operation'
  | 'target-unreachable'
  | 'unsupported-target'
  | 'corrupt-source'
  | 'encrypted-source'
  | 'pdf-lock-forbids'
  | 'output-exists'
  | 'output-collision'
  | 'output-is-input'
  | 'empty-directory'
  | 'invalid-arguments'
  | 'conversion-failed'
  | 'disk-full'
  | 'output-invalid'
  | 'not-a-directory'
  | 'symlink-loop'
  | 'path-too-long'
  | 'unreadable-path'
  | 'invalid-page-range'
  | 'invalid-cut'
  | 'empty-selection'
  | 'invalid-dpi'
  | 'extension-missing'
  | 'extension-corrupt'
  | 'extension-unsupported'
  | 'extension-outdated'
  | 'extension-download-failed'
  | 'extension-in-use'
  | 'no-subject'
  | 'boost-too-large'
  | 'boost-too-slow'
  | 'resize-too-large'
  | 'nothing-to-trim'
  | 'animated-trim'
  | 'nothing-to-crop'
  | 'animated-crop'
  | 'animated-rotate'
  | 'update-unavailable'
  | 'update-denied'
  | 'update-failed'
  | 'update-unreachable'
  | 'no-clipboard-image'
  | 'clipboard-unavailable'
  | 'clipboard-tool-missing'
  | 'nothing-to-undo'
  | 'cannot-compress-more'
  | 'ffmpeg-missing'
  | 'encoder-missing'
  | 'no-sound'
  | 'source-changed'
  | 'language-unsupported'
  | 'transcribe-unavailable'
  | 'read-unavailable'
  | 'no-text'
  | 'no-speech'
  | 'link-unavailable'
  | 'link-sign-in'
  | 'link-sign-in-blocked'
  | 'unexpected'

/** Lives beside `Warning` in types.ts; re-exported so both stable vocabularies import from here (spec §3.2). */
export type { WarningCode } from './types.js'

interface ForgeErrorInit {
  code: ErrorCode
  title: string
  detail: string
  short?: string
  hint?: string
  shellHint?: string
  cause?: unknown
}

export class ForgeError extends Error {
  readonly code: ErrorCode
  readonly title: string
  readonly detail: string
  /**
   * The detail in one line, for the shell's one-line refusal row. Absent
   * means the shell shows `detail`.
   */
  readonly short?: string
  /** The way forward, phrased for the CLI — flags, not slash commands. */
  readonly hint?: string
  /**
   * The same advice phrased for the interactive shell, where it differs.
   *
   * A slash command (`/convert`, `/pdf`) is only something you can type
   * inside the shell; printed by the CLI it is advice nobody can follow. The
   * reverse holds for flags like `--debug`. Absent means `hint` reads the
   * same on both surfaces. Data only — choosing which to show is the
   * renderer's job (`renderError` for the CLI, `shell/blocks.tsx`).
   */
  readonly shellHint?: string

  constructor(init: ForgeErrorInit) {
    super(
      init.detail === '' ? init.title : `${init.title}: ${init.detail}`,
      init.cause === undefined ? undefined : { cause: init.cause },
    )
    this.name = 'ForgeError'
    this.code = init.code
    this.title = init.title
    this.detail = init.detail
    this.short = init.short
    this.hint = init.hint
    this.shellHint = init.shellHint
  }
}

export function isForgeError(e: unknown): e is ForgeError {
  return e instanceof ForgeError
}

export function fileNotFound(path: string): ForgeError {
  return new ForgeError({
    code: 'file-not-found',
    title: 'File not found',
    detail: `${displayName(path)} could not be found.`,
    short: `${displayName(path)} could not be found.`,
    hint: 'Check the filename and try again.',
  })
}

export function notAFile(path: string): ForgeError {
  return new ForgeError({
    code: 'not-a-file',
    title: 'Not a file',
    detail: `${displayName(path)} is not a file.`,
    short: `${displayName(path)} is not a file.`,
    hint: 'Point Forge at an image, or at a directory of images.',
  })
}

export function permissionDenied(path: string): ForgeError {
  return new ForgeError({
    code: 'permission-denied',
    title: 'Permission denied',
    detail: `${displayName(path)} could not be read.`,
    short: `${displayName(path)} could not be read.`,
    hint: 'Check the file permissions and try again.',
  })
}

/** `stat` reports ENOTDIR when some earlier segment of the path — not necessarily the last one — is a file, not a directory. A mistyped or concatenated path is the common cause. */
export function notADirectory(path: string): ForgeError {
  return new ForgeError({
    code: 'not-a-directory',
    title: 'Invalid path',
    detail: `${displayName(path)} could not be found: part of its path is not a directory.`,
    short: `part of ${displayName(path)}'s path is not a folder.`,
    hint: 'Check the path and try again.',
  })
}

export function symlinkLoop(path: string): ForgeError {
  return new ForgeError({
    code: 'symlink-loop',
    title: 'Too many symbolic links',
    detail: `${displayName(path)} could not be resolved: its path contains a symbolic-link loop.`,
    short: `${displayName(path)}'s path loops back on itself.`,
    hint: 'Check for a circular symlink somewhere in the path.',
  })
}

export function pathTooLong(path: string): ForgeError {
  return new ForgeError({
    code: 'path-too-long',
    title: 'Path too long',
    detail: `${displayName(path)}'s path is too long for the filesystem to resolve.`,
    short: `${displayName(path)}'s path is too long.`,
    hint: 'Use a shorter path and try again.',
  })
}

/**
 * The fallback for any `stat` failure that isn't one of the specific cases
 * above — Forge 0.1 aims to name every errno it has a good message for, but
 * the filesystem can still fail in ways it hasn't anticipated, and that must
 * become a readable error rather than an unhandled throw. `cause` is kept so
 * `--debug` can still show what actually happened.
 */
export function unreadablePath(path: string, cause: unknown): ForgeError {
  return new ForgeError({
    code: 'unreadable-path',
    title: 'Could not read path',
    detail: `${displayName(path)} could not be checked.`,
    short: `${displayName(path)} could not be checked.`,
    hint: 'Check the path and try again.',
    cause,
  })
}

/** Labels said as a word, not letter by letter. */
const SAID_AS_WORDS = new Set(['HEIC', 'HEVC', 'FLAC', 'RAW'])

/**
 * "a" or "an" before a word, as it is said: a format label in capitals is
 * read letter by letter (an MP4, an SVG, a PNG), unless it is said as a word
 * (a HEIC, a FLAC); any other word by its first letter (an Opus, a WebM).
 */
export function withArticle(word: string): string {
  const spelt = /^[A-Z0-9]+$/.test(word) && !SAID_AS_WORDS.has(word)
  const an = spelt ? /^[AEFILMNORSX8]/.test(word) : /^[aeiou]/i.test(word)
  return `${an ? 'an' : 'a'} ${word}`
}

/** What a source is, in a sentence: an image, a document, a video or a sound file. */
export function kindWord(source: SourceInfo): string {
  if (source.kind === 'image') return 'image'
  if (source.kind === 'document') return 'document'
  const sound = source.facts ? !source.facts.video : FORMATS[source.format].media === 'sound'
  return sound ? 'sound file' : 'video'
}

export function unsupportedSource(path: string, detected: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-source',
    title: 'Unsupported file type',
    detail: `${displayName(path)} is ${detected}, which Forge cannot read.`,
    short: `${displayName(path)} is ${detected}, which Forge cannot read.`,
  })
}

/** A palette needs pixels. `detected` is what probing found, such as "a PDF". */
export function notAnImage(path: string, detected: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-source',
    title: 'Not an image',
    detail: `${displayName(path)} is ${detected}, not an image.`,
    hint: 'A palette is taken from a photo, a screenshot or artwork.',
  })
}

/** Every pixel is transparent, so there is no colour to take. */
export function nothingVisible(path: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-source',
    title: 'Nothing to take colours from',
    detail: `${displayName(path)} has no visible pixels.`,
  })
}

/** `forge card`: the text holds no colour at all. `label` names the file, or "the text from stdin". */
export function noColours(label: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-source',
    title: 'No colours',
    detail: `There are no colours in ${label} that Forge can read.`,
    hint: 'Write one a line, a name and a colour (bg #F8F1E6), or use a CSV with name and hex columns, CSS variables or design tokens.',
  })
}

/** `forge card`: some lines or tokens are not colours, so no card is drawn rather than a card missing some. */
export function notColours(label: string, bad: string[]): ForgeError {
  const shown = bad.slice(0, 8).join('; ')
  const more = bad.length > 8 ? `; and ${bad.length - 8} more` : ''
  return new ForgeError({
    code: 'unsupported-source',
    title: 'Not colours',
    detail: `${bad.length === 1 ? 'One line' : `${bad.length} lines`} of ${label} could not be read as a colour: ${shown}${more}.`,
    hint: 'Write each as a name and a colour, such as bg #F8F1E6, or take the line out.',
  })
}

/**
 * HEIC is decoded by macOS's own `sips`, because Sharp's prebuilt binary
 * ships libheif without an HEVC decoder for licensing reasons. This is the
 * one condition that can take HEIC away, and it deserves to say so rather
 * than surfacing as a generic conversion failure.
 *
 * Windows has no sips, and its own HEVC codec is a paid add-on on many PCs,
 * so there HEIC is decoded by Forge's optional `heic` extension — and the way
 * forward is installing it. Linux has neither, and gets the same extension.
 */
export function heicDecoderUnavailable(
  path: string,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  if (platform !== 'darwin') {
    // Spelt out rather than osName(): core must not load src/extensions.
    const os = platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : 'this system'
    return new ForgeError({
      code: 'heic-decoder-unavailable',
      title: 'Cannot read HEIC here',
      detail: `${displayName(path, platform)} is a HEIC photo, which needs Forge's free HEIC extension on ${os}.`,
      short: 'HEIC needs the heic extension.',
      hint: 'Install it with: forge extensions add heic',
      shellHint: 'Open /extensions to install it.',
    })
  }
  return new ForgeError({
    code: 'heic-decoder-unavailable',
    title: 'Cannot read HEIC here',
    detail: `${displayName(path)} is a HEIC photo, which Forge decodes with the macOS sips tool.`,
    short: 'HEIC needs sips, which could not be run.',
    hint: 'sips could not be run. It ships with macOS at /usr/bin/sips.',
  })
}

/**
 * Camera RAW is decoded by macOS itself, through `sips` (engines/raw.ts):
 * Sharp has no RAW decoder, and a TIFF reader sees only the small preview
 * most RAW files carry.
 *
 * Windows and Linux have no sips, so there RAW is decoded by Forge's optional
 * `raw` extension (LibRaw), and the way forward is installing it — the same
 * shape as HEIC's refusal.
 */
export function rawDecoderUnavailable(
  path: string,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  if (platform !== 'darwin') {
    // Spelt out rather than osName(): core must not load src/extensions.
    const os = platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : 'this system'
    return new ForgeError({
      code: 'raw-decoder-unavailable',
      title: 'Cannot read RAW here',
      detail: `${displayName(path, platform)} is a camera RAW photo, which needs Forge's free RAW extension on ${os}.`,
      short: 'RAW needs the raw extension.',
      hint: 'Install it with: forge extensions add raw',
      shellHint: 'Open /extensions to install it.',
    })
  }
  return new ForgeError({
    code: 'raw-decoder-unavailable',
    title: 'Cannot read RAW here',
    detail: `${displayName(path, platform)} is a camera RAW photo, which Forge reads with macOS's own RAW support.`,
    short: 'RAW needs sips, which could not be run.',
    hint: 'sips could not be run. It ships with macOS at /usr/bin/sips.',
  })
}

/**
 * A RAW file whose camera this Mac does not know: macOS reads each model
 * separately, and a camera newer than the system is the usual reason.
 */
export function rawCameraUnsupported(path: string): ForgeError {
  return new ForgeError({
    code: 'raw-decoder-unavailable',
    title: 'Cannot read this RAW',
    detail: `${displayName(path)} is a camera RAW photo that this Mac cannot read.`,
    short: 'macOS cannot read RAW photos from this camera.',
    hint: 'A newer camera usually needs a newer macOS.',
  })
}

/**
 * A lossless format has no quality to trade away, so `/compress` on one would
 * promise something the encoder cannot do. Naming that is better than a
 * silent no-op, and the hint points at the thing that *would* work.
 */
export function unsupportedCompress(source: SourceInfo, target?: FormatId): ForgeError {
  const name = displayName(source.path)

  /**
   * A conversion asked to fit a size. The size applies to the target, so the
   * refusal must name the target: telling `photo.jpg --to png --max-size`
   * that photo.jpg is lossless would be false. Same code as the compression
   * refusals below, because it is the same refusal with a different subject.
   */
  if (target !== undefined && target !== source.format) {
    const label = FORMATS[target].label
    if (!FORMATS[target].lossy) {
      return new ForgeError({
        code: 'unsupported-compress',
        title: 'Cannot fit that to a size',
        detail: `${label} is lossless — there is no quality to trade away, so ${name} cannot be made to fit as ${label}.`,
        hint: 'Drop --max-size, or choose a lossy target. forge --formats lists them.',
        shellHint: 'Choose a lossy target to aim for a size.',
      })
    }
    return new ForgeError({
      code: 'unsupported-compress',
      title: 'Cannot fit that to a size',
      detail: `Forge cannot search ${name} → ${label} toward a size yet.`,
      hint: 'Convert it first, then compress the result with --max-size.',
      shellHint: 'Convert it first, then /compress the result to a size.',
    })
  }

  /**
   * A PDF gets its own wording because the lossless line below is FALSE for
   * one. A PDF is a container: its pages are usually JPEGs, and re-encoding
   * them measured 79% smaller on a photo brochure. Telling someone there is
   * "no quality to trade away" sent them hunting for a workaround that does
   * not exist; a PDF with images does compress; this refusal only reaches one with nothing re-encodable in it.
   */
  if (source.kind === 'document' && source.format === 'pdf') {
    const skipped = source.images?.skipped ?? 0
    return new ForgeError({
      code: 'unsupported-compress',
      title: 'Nothing to compress',
      detail:
        skipped > 0
          ? `${name}'s images are a kind Forge cannot re-encode, so there is nothing to make smaller.`
          : `${name} has no images — it is text and layout, which compression cannot shrink.`,
      hint: 'Try a page operation such as --extract to keep fewer pages, or --to <format> to turn its pages into images.',
      shellHint: 'Try /pdf to keep fewer pages, or /convert to turn its pages into images.',
    })
  }

  // A docx/doc has no images for this action to re-encode — same conclusion
  // as the lossless-image case below, reached for a different reason, so it
  // needs its own wording rather than falling into "is lossless."
  if (source.kind === 'document') {
    return new ForgeError({
      code: 'unsupported-compress',
      title: 'Nothing to compress',
      detail: `${name} is ${FORMATS[source.format].label}, which has no images Forge can re-encode.`,
      hint: `Use --to pdf to change it to PDF instead: forge ${name} --to pdf`,
      shellHint: 'Use /convert to change it to PDF instead.',
    })
  }

  // HEIC and RAW are lossy, but Forge reads them and never writes them, so a
  // smaller one cannot be made. "Lossless" would be false for both.
  if (source.kind === 'image' && FORMATS[source.format].lossy) {
    return new ForgeError({
      code: 'unsupported-compress',
      title: 'Cannot compress this format',
      detail: `Forge can read ${FORMATS[source.format].label} but cannot write it, so ${name} cannot be made smaller as ${FORMATS[source.format].label}.`,
      hint: `Make it a smaller JPEG instead: forge ${name} --to jpeg --quality 80`,
      shellHint: 'Use /convert to make it a JPEG instead.',
    })
  }

  return new ForgeError({
    code: 'unsupported-compress',
    title: 'Nothing to compress',
    detail: `${name} is ${FORMATS[source.format].label}, which is lossless — there is no quality to trade away.`,
    hint: 'Use --to to change it to a smaller format instead. forge --formats lists them.',
    shellHint: 'Use /convert to change it to a smaller format instead.',
  })
}

/**
 * `/pdf` mode is armed and expects the next dropped file to be a PDF — its
 * five page operations (merge, split, extract, delete, rotate) have nothing
 * to act on otherwise. Falls back to `/convert`'s target picker, the same
 * "route it somewhere useful instead of a dead end" rule `unsupportedCompress`
 * follows for its own mismatches.
 */
export function unsupportedPdf(source: SourceInfo): ForgeError {
  const name = displayName(source.path)
  return new ForgeError({
    code: 'unsupported-pdf',
    title: '/pdf needs a PDF',
    detail: `${name} is ${FORMATS[source.format].label}, not a PDF.`,
    hint: 'Converting it instead.',
  })
}

/**
 * A page operation that does not fit the files it was given: a JPEG handed to
 * --merge, a single PDF handed to --merge, a one-page PDF handed to --split.
 * `reason` is the action's own `unavailable()` text, the same words the shell's
 * /pdf hub shows beside a dimmed row.
 *
 * This gets its own code rather than `invalid-arguments`. The command was
 * well-formed and would succeed on other files, which makes it exit 1, while
 * `invalid-arguments` always means exit 2 (spec §3.4).
 */
export function unsupportedOperation(action: string, reason: string, hint?: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-operation',
    title: `Cannot ${action} these files`,
    detail: `Not available for these files: ${reason}.`,
    hint: hint ?? 'Page operations work on PDFs: --merge takes two or more, the others take one.',
    shellHint: hint ?? 'Use /pdf with a PDF staged — two or more for merge.',
  })
}

/**
 * The search found nothing small enough. Reporting the smallest achievable
 * size teaches the user what is actually possible; writing a file that
 * quietly misses the number they asked for does not.
 */
export function targetUnreachable(
  source: SourceInfo,
  targetBytes: number,
  smallest: number,
): ForgeError {
  // A video's floor is worked out, not searched for: the smallest it gets.
  const detail =
    source.kind === 'media'
      ? `The smallest ${displayName(source.path)} can get is ${formatBytes(smallest)}, which is still over ${formatBytes(targetBytes)}.`
      : `${displayName(source.path)} is ${formatBytes(smallest)} even at the lowest quality, which is still over ${formatBytes(targetBytes)}.`
  return new ForgeError({
    code: 'target-unreachable',
    title: 'Cannot get that small',
    detail,
    hint: 'Try a larger --max-size, or --to a smaller format.',
    shellHint: 'Try a larger target, or /convert to a smaller format.',
  })
}

/** A silent video asked for as sound: "is an MOV video" did not say why not. */
function silentToSound(source: SourceInfo, requested: string): boolean {
  const target = (FORMATS as Record<string, { media?: string } | undefined>)[requested]
  return (
    source.kind === 'media' &&
    source.facts?.audio === undefined &&
    source.facts?.video !== undefined &&
    target?.media === 'sound'
  )
}

export function unsupportedTarget(
  source: SourceInfo,
  requested: string,
  available: FormatId[],
): ForgeError {
  return new ForgeError({
    code: 'unsupported-target',
    title: `Cannot convert ${displayName(source.path)} to ${requested}`,
    detail: silentToSound(source, requested)
      ? `${displayName(source.path)} is a video with no sound, so there is none to save.`
      : `${displayName(source.path)} is ${withArticle(FORMATS[source.format].label)} ${kindWord(source)}.`,
    hint: `Available: ${available.join(', ')}`,
  })
}

/**
 * Thrown when a source could not be decoded and nothing identified its
 * format first — `imageEngine.probe`'s generic `sharp(path).metadata()`
 * failure, or (via `engines/registry.ts`'s `probe`) whichever engine's
 * classified error wins when every engine declines. The wording must stay
 * format-neutral for exactly that reason: with more than one engine
 * registered, claiming "as an image" (or any other format) here would
 * assert something the probe never actually determined.
 *
 * Where the format HAS already been identified from content before decoding
 * failed — HEIC via its `ftyp` container brand, for instance — use
 * `corruptFormatSource` instead, which names it: vagueness is only honest
 * when the vagueness is real.
 */
export function corruptSource(path: string, cause: unknown): ForgeError {
  return new ForgeError({
    code: 'corrupt-source',
    title: 'Damaged file',
    detail: `${displayName(path)} could not be read. It may be damaged, or not a format Forge recognises.`,
    short: `${displayName(path)} could not be read.`,
    hint: 'The file may be incomplete or corrupted.',
    cause,
  })
}

/**
 * Thrown when a source's format was already identified from its own content
 * — before decoding it was attempted, not guessed afterwards — but decoding
 * then failed anyway. `corruptSource`'s wording must stay neutral because at
 * that point the format is genuinely unknown; this sibling exists for the
 * opposite case, where the caller already knows what the file is and the
 * message should say so.
 */
export function corruptFormatSource(path: string, format: FormatId, cause: unknown): ForgeError {
  return new ForgeError({
    code: 'corrupt-source',
    title: `Damaged ${FORMATS[format].label}`,
    detail: `${displayName(path)} is ${withArticle(FORMATS[format].label)} file, but its content could not be read.`,
    short: `${displayName(path)} could not be read.`,
    hint: 'The file may be incomplete or corrupted.',
    cause,
  })
}

/**
 * A password-protected PDF probes successfully (`load` passes
 * `ignoreEncryption: true` so `encrypted: true` can be reported), but no page
 * operation can actually read its content until it is unlocked. This is
 * thrown at the start of each operation rather than left to surface as
 * whatever pdf-lib does partway through — a generic parse failure at the
 * last step would not tell the user what is actually wrong.
 */
export function encryptedSource(
  path: string,
  opts: { attempted?: boolean; edits?: boolean } = {},
): ForgeError {
  const name = displayName(path)
  return new ForgeError({
    code: 'encrypted-source',
    title: 'This PDF is password-protected',
    detail: `${name} is password-protected.`,
    short: `${name} is password-protected.`,
    hint: opts.attempted
      ? // A password was given and it did not open the file. The old hint
        // suggested --password-stdin, the flag that had just been used, which
        // sent people round in a circle (spec §3.1). It deliberately says
        // nothing about the attempt itself (invariant 8).
        "That password didn't open it. Check it and try again."
      : opts.edits
        ? // A Mac changes a locked PDF's pages once it has the password
          // (engines/pdf-lock.ts); only the password is missing.
          'Enter password with --password-stdin.'
        : // Off a Mac Forge cannot decrypt-and-write a PDF — the only libraries
          // that can are AGPL, and Forge is MIT (phase-4a spec, Amendments 1
          // and 2) — so this points at what works everywhere: rendering it.
          `Convert it to images instead:  forge ${name} --to jpeg --password-stdin`,
  })
}

/**
 * A locked PDF that opens, but whose lock forbids this change (its pages, or
 * its content for Compress), and the password given is not the owner's. The
 * owner's password lifts that: Forge does not go round the lock.
 */
export function lockForbids(path: string, gavePassword: boolean): ForgeError {
  const name = displayName(path)
  return new ForgeError({
    code: 'pdf-lock-forbids',
    title: 'This PDF does not allow changes',
    detail: `${name} is locked.`,
    short: `${name} is locked.`,
    hint: gavePassword ? 'Password Incorrect' : 'Enter password with --password-stdin.',
    shellHint: gavePassword ? 'Password Incorrect' : 'Enter password',
  })
}

/**
 * Whether the operation that produced this output takes `--output` at all.
 *
 * Only `convert` does: a page operation names its outputs from its sources
 * and `cli/args.ts` refuses `--output` on one outright, so offering the flag
 * as the way out of a refusal would be advising something the same run
 * rejects. Defaulted to `convert` because `core/plan.ts`, the other caller of
 * both refusals below, only ever builds conversions.
 */
const takesOutputFlag = (op: Job['op']): boolean =>
  op === 'convert' || op === 'boost' || op === 'remove-background'

export function outputExists(path: string, op: Job['op'] = 'convert'): ForgeError {
  return new ForgeError({
    code: 'output-exists',
    title: 'File already exists',
    detail: `${displayName(path)} is already there.`,
    hint: takesOutputFlag(op)
      ? 'Pass --force to replace it, or choose a different --output.'
      : 'Pass --force to replace it, or move the existing file out of the way.',
    // The shell has no --force or --output: it asks instead (Replace, and
    // Keep both for a conversion) whenever it meets an existing file.
    shellHint: 'Run it again and Forge will ask before replacing it.',
  })
}

/**
 * Two distinct sources resolved to the same output path. Unlike outputExists,
 * nothing was "already there" before this run started — the collision is
 * between two of the user's own inputs, so --force (which means "overwrite
 * what's on disk") must never suppress it.
 */
export function outputCollision(paths: [string, string], output: string): ForgeError {
  return new ForgeError({
    code: 'output-collision',
    title: 'Two files want the same output',
    detail: `${displayName(paths[0])} and ${displayName(paths[1])} would both become ${displayName(output)}.`,
    hint: 'Convert them separately, or use --output to send them to different folders.',
    shellHint: 'Convert them one at a time.',
  })
}

/**
 * One job whose own `outputs` name the same path twice — a separated extract
 * handed a repeated page, say. Distinct from `outputCollision`, which is
 * shaped for two *different* sources landing on one name: reusing it here
 * printed "source.pdf and source.pdf would both become out.pdf", a sentence
 * about a situation that is not the one that happened.
 *
 * Shares the `output-collision` code because it is the same kind of fault
 * and, like its sibling, is never overridable by `--force`: it is the job's
 * own plan asking to write two different things to one path, which can only
 * be a bug in whatever produced the job.
 */
export function selfCollision(source: string, output: string): ForgeError {
  return new ForgeError({
    code: 'output-collision',
    title: 'One output, written twice',
    detail: `${displayName(source)} would write ${displayName(output)} twice, and only the second would survive.`,
    hint: 'Every output has to be its own file. Check the selection for a repeated page.',
  })
}

export function outputIsInput(path: string, op: Job['op'] = 'convert'): ForgeError {
  return new ForgeError({
    code: 'output-is-input',
    title: 'Output would replace the original',
    detail: `${displayName(path)} is both the input and the output.`,
    hint: takesOutputFlag(op)
      ? 'Choose a different --output, or pass --force to overwrite in place.'
      : 'Move or rename that file first, or pass --force to overwrite it in place.',
    // The shell deliberately offers no in-place overwrite: a conversion goes
    // back to its destination step, a page operation back to /pdf.
    shellHint: takesOutputFlag(op)
      ? 'Choose a different folder to save it in.'
      : 'Move or rename that file first.',
  })
}

/**
 * The write-side sibling of `permissionDenied`: the destination folder exists
 * (or would be created inside one) that this user cannot write to.
 *
 * Shares the `permission-denied` code because it is the same fault the user
 * fixes the same way. Names the folder, not the source — the source was read
 * fine, and "photo.png could not be read" would send them to the wrong file.
 */
export function outputPermissionDenied(path: string, cause?: unknown): ForgeError {
  return new ForgeError({
    code: 'permission-denied',
    title: 'Permission denied',
    detail: `${displayName(dirname(path))} is not a folder you can write to.`,
    hint: 'Choose a different --output, or check the folder permissions.',
    shellHint: 'Choose a different folder, or check its permissions.',
    cause,
  })
}

/** The errno codes that mean "you may not write here", not "this path is bad". */
const PERMISSION_CODES = new Set(['EACCES', 'EPERM', 'EROFS'])

/**
 * Names a failed write by its errno, so a refusal by the filesystem reads as
 * one instead of as a generic conversion failure. Anything it has no better
 * name for is returned untouched for the caller to wrap as it already does.
 */
export function classifyWriteError(path: string, cause: unknown): unknown {
  if (isForgeError(cause)) return cause
  const code = (cause as NodeJS.ErrnoException | null)?.code
  if (code !== undefined && PERMISSION_CODES.has(code)) return outputPermissionDenied(path, cause)
  if (code === 'ENOSPC' || code === 'EDQUOT') return diskFull(path, cause, path)
  if (code === 'ENAMETOOLONG') return nameTooLong(path, cause)
  return cause
}

export function outputInvalid(path: string, cause: unknown): ForgeError {
  return new ForgeError({
    code: 'output-invalid',
    title: 'Cannot write there',
    detail: `${path} could not be written to.`,
    hint: 'Check that the path is valid and that you have permission to write to it.',
    cause,
  })
}

export function emptyDirectory(path: string): ForgeError {
  return new ForgeError({
    code: 'empty-directory',
    title: 'No images found',
    detail: `${displayName(path)} contains no images Forge can convert.`,
    hint: 'Try --recursive to look inside subfolders.',
    // The shell reads a dropped folder non-recursively and has no --recursive.
    shellHint:
      'Only files directly inside a folder are read — drop the files themselves, or the folder that holds them.',
  })
}

/**
 * A cut that starts at or after the file's end. The file's, not the command's:
 * the same --cut fits a longer one, so it is exit 1 (EXIT_CODES_HELP).
 */
export function cutKeepsNothing(path: string, length: string): ForgeError {
  return new ForgeError({
    code: 'invalid-cut',
    title: 'Cut past the end',
    detail: `The cut keeps nothing of ${displayName(path)}: it starts at or after its end.`,
    hint: `It is ${length} long.`,
  })
}

/** `forge transcribe <picture|pdf> --to …`: --to is for a recording, which the same flag fits. */
export function toNotForPages(name: string): ForgeError {
  return new ForgeError({
    code: 'unsupported-operation',
    title: 'Cannot use --to here',
    detail: '--to is for video and sound: a picture or PDF gives its text as it is.',
    hint: `Try: forge transcribe ${name}`,
  })
}

/** The config folder cannot be written: a read-only home, or XDG_CONFIG_HOME naming a file. */
export function settingsNotSaved(dir: string, cause: unknown): ForgeError {
  const code = (cause as NodeJS.ErrnoException | null)?.code
  return new ForgeError({
    code: code !== undefined && PERMISSION_CODES.has(code) ? 'permission-denied' : 'output-invalid',
    title: 'Settings not saved',
    detail: `${dir} is not a folder Forge can write to.`,
    cause,
  })
}

export function invalidArguments(detail: string, hint?: string): ForgeError {
  return new ForgeError({ code: 'invalid-arguments', title: 'Invalid arguments', detail, hint })
}

/** A command that needs files, given none: the title says it all, so there is no detail. */
export function noFilesGiven(hint: string): ForgeError {
  return new ForgeError({ code: 'invalid-arguments', title: 'No files given', detail: '', hint })
}

/** `--background` (or MCP `background`) that is not a colour. */
export function badBackground(raw: string, flag = '--background'): ForgeError {
  return invalidArguments(
    `${flag} takes a colour, not '${raw}'.`,
    'Try a hex code (#ffffff), rgb(), hsl(), oklch() or a colour name.',
  )
}

/** `--split at=N` past what can be cut: a split point is a page to cut after. */
export function invalidSplitPoint(n: number, name: string, pageCount: number): ForgeError {
  const last = Math.max(pageCount - 1, 0)
  return new ForgeError({
    code: 'invalid-page-range',
    title: 'Page range not understood',
    detail: `'${n}' is outside 1 and ${last}.`,
    hint: `${name} has ${pageCount} pages, so it can be cut after page 1 to ${last}.`,
  })
}

export function invalidPageRange(_input: string, detail: string, pageCount: number): ForgeError {
  return new ForgeError({
    code: 'invalid-page-range',
    title: 'Page range not understood',
    detail,
    hint: `This document has ${pageCount} pages. Use numbers and spans, like '3-7, 12, 20-'.`,
  })
}

/**
 * Extract and delete both refuse to write an empty document rather than
 * silently producing one — an extract with no pages selected, or a delete
 * that would remove every page. `detail` says which.
 */
export function emptySelection(detail: string): ForgeError {
  return new ForgeError({
    code: 'empty-selection',
    title: 'Nothing to write',
    detail,
    hint: 'Select at least one page to keep.',
  })
}

/**
 * `--split every=N` with N at or past the page count has no cut to make: it
 * would write the whole document again as one file, which is a copy, not a
 * split (QA 05 #12). Refused as a bad argument, as `every=0` is.
 */
export function nothingToSplit(path: string, pageCount: number, every: number): ForgeError {
  return new ForgeError({
    code: 'invalid-arguments',
    title: 'Nothing to split',
    detail: `${displayName(path)} has ${pageCount} pages; splitting every ${every} makes only one file.`,
    hint: `Use every=N with N below ${pageCount}.`,
  })
}

/**
 * `--dpi` and the shell's resolution picker both funnel here. The bounds
 * are measured, not arbitrary: below 36 the render is illegible, and 600 on
 * a several-hundred-page scan is tens of gigabytes of PNG and minutes of
 * rendering — worth refusing rather than letting someone discover it.
 */
export function invalidDpi(value: unknown): ForgeError {
  return new ForgeError({
    code: 'invalid-dpi',
    title: 'Invalid resolution',
    detail: `${String(value)} is not a resolution Forge can use.`,
    hint: 'Give a number between 36 and 600. The default is 150.',
  })
}

export function extensionMissing(id: string): ForgeError {
  return new ForgeError({
    code: 'extension-missing',
    title: 'Extension not installed',
    detail: `${id} is an optional extension and is not installed.`,
    hint: `Install it with: forge extensions add ${id}`,
    shellHint: 'Open /extensions to install it.',
  })
}

/** The installed version cannot do what was asked; a newer one can (`since`). */
export function extensionOutdated(
  id: string,
  what: string,
  have: string,
  since: string,
): ForgeError {
  return new ForgeError({
    code: 'extension-outdated',
    title: 'Extension out of date',
    detail: `${id} ${have} cannot ${what}; that needs ${since} or later.`,
    hint: `Update it with: forge extensions add ${id}`,
    shellHint: 'Open /extensions to update it.',
  })
}

export function extensionCorrupt(id: string, detail: string): ForgeError {
  return new ForgeError({
    code: 'extension-corrupt',
    title: 'Extension failed verification',
    detail: `${id}: ${detail}`,
    hint: `Nothing was installed. Try again with: forge extensions add ${id}`,
    shellHint: 'Nothing was installed. Try again from /extensions.',
  })
}

export function extensionUnsupported(
  id: string,
  reason: string,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  const machine = platform === 'win32' ? 'PC' : platform === 'darwin' ? 'Mac' : 'computer'
  return new ForgeError({
    code: 'extension-unsupported',
    title: 'Extension not available here',
    detail: `${id} cannot be installed on this ${machine}: ${reason}`,
    hint: 'See what is available with: forge extensions',
    shellHint: 'See what is available in /extensions.',
  })
}

/**
 * An extension the catalogue has no build of for this OS at all — remove
 * background on Windows. Not "this machine cannot": no machine running this
 * OS can, so the sentence names the OS. `title` is the catalogue's.
 */
export function extensionNotOffered(
  title: string,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  const os =
    platform === 'win32'
      ? 'Windows'
      : platform === 'darwin'
        ? 'macOS'
        : platform === 'linux'
          ? 'Linux'
          : 'this system'
  return new ForgeError({
    code: 'extension-unsupported',
    title: 'Extension not available here',
    detail: `${title} is not available on ${os}.`,
    hint: 'See what is available with: forge extensions',
    shellHint: 'See what is available in /extensions.',
  })
}

/** Forge was not installed with `npm i -g` (a checkout, npx), so it cannot replace itself. */
export function updateUnavailable(version: string): ForgeError {
  return new ForgeError({
    code: 'update-unavailable',
    title: 'Cannot update this Forge',
    detail: `This copy of Forge was not installed with npm i -g, so ${version} cannot be installed over it.`,
    hint: 'npm i -g forge-terminal',
  })
}

/**
 * npm was refused write access to the global folder: Node installed for the
 * whole Mac. On Windows the usual cause is a running Forge — Windows will not
 * let a loaded DLL be replaced — and there is no sudo.
 */
export function updateDenied(
  version: string,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  if (platform === 'win32') {
    return new ForgeError({
      code: 'update-denied',
      title: 'Forge is in use',
      detail: `npm could not replace Forge's files to update it to ${version}. Windows keeps them locked while Forge runs: close every Forge window, then run the command below. If Node is installed for every user, run it in a terminal opened as administrator.`,
      short: 'Windows locks Forge while it runs: close it, then run this',
      hint: `npm i -g forge-terminal@${version}`,
    })
  }
  return new ForgeError({
    code: 'update-denied',
    title: 'npm needs permission',
    detail: `npm needs permission to update Forge to ${version}.`,
    short: 'npm needs permission to update Forge',
    hint: `sudo npm i -g forge-terminal@${version}`,
  })
}

export function updateFailed(version: string, detail: string): ForgeError {
  return new ForgeError({
    code: 'update-failed',
    title: 'Update failed',
    detail: `npm could not install Forge ${version}: ${detail}`,
    short: 'npm could not install the update',
    hint: `npm i -g forge-terminal@${version}`,
  })
}

/** Asked to check now, and the registry could not be reached. */
export function updateUnreachable(): ForgeError {
  return new ForgeError({
    code: 'update-unreachable',
    title: 'Could not check for updates',
    detail: 'The npm registry could not be reached.',
    short: 'could not reach npm',
    hint: 'Check your connection, then run: forge update',
    shellHint: 'Check your connection, then try again.',
  })
}

export function extensionDownloadFailed(id: string, detail: string): ForgeError {
  return new ForgeError({
    code: 'extension-download-failed',
    title: 'Download failed',
    detail: `${id}: ${detail}`,
    hint: `Check your connection, then run: forge extensions add ${id}`,
    shellHint: 'Check your connection, then try again from /extensions.',
  })
}

/** A download that failed for want of disk space: same code, but the hint is not "check your connection". */
export function extensionDiskFull(id: string, detail: string): ForgeError {
  return new ForgeError({
    code: 'extension-download-failed',
    title: 'Not enough disk space',
    detail: `${id}: ${detail}`,
    hint: `Free some disk space, then run: forge extensions add ${id}`,
    shellHint: 'Free some disk space, then try again from /extensions.',
  })
}

/**
 * Another forge is using the extension: removing it would delete the model
 * under a running job, and a second job waited as long as it sensibly can.
 */
export function extensionBusy(
  id: string,
  holder: { pid: number; what?: string } | undefined,
  action: 'run' | 'remove',
): ForgeError {
  const who = holder
    ? holder.what
      ? `${holder.what} (forge, pid ${holder.pid})`
      : `another forge (pid ${holder.pid}) is using it`
    : 'another forge is using it'
  return new ForgeError({
    code: 'extension-in-use',
    title: 'Extension in use',
    detail: `${id} is in use: ${who}.`,
    hint:
      action === 'remove'
        ? `Wait for that job to finish, then run: forge extensions remove ${id}`
        : 'Wait for that job to finish, then try again.',
    shellHint:
      action === 'remove'
        ? 'It can be removed when that job finishes.'
        : 'Try again when that job finishes.',
  })
}

export function noSubject(path: string): ForgeError {
  return new ForgeError({
    code: 'no-subject',
    title: 'No subject found',
    detail: `${displayName(path)} has no clear subject to cut out.`,
    hint: 'Try a photo where the subject stands apart from the background.',
  })
}

export function boostTooLarge(path: string, maxScale: number, scale?: number): ForgeError {
  if (scale === 1)
    return new ForgeError({
      code: 'boost-too-large',
      title: 'Too large to sharpen',
      detail: `${displayName(path)} is too large to sharpen.`,
      hint: 'Sharpen works on images up to 16,384 px a side and 100 megapixels.',
    })
  return new ForgeError({
    code: 'boost-too-large',
    title: 'Too large to boost',
    detail:
      maxScale >= 2
        ? `${displayName(path)} is too large to boost that far; ${maxScale}x is the most it can take.`
        : `${displayName(path)} is already too large to boost.`,
    hint:
      maxScale >= 2 ? `Try --boost ${maxScale}.` : 'Boost works on images up to 100 megapixels.',
    shellHint: maxScale >= 2 ? `Choose ${maxScale}x instead.` : undefined,
  })
}

/**
 * Boost (or Sharpen, at 1x) stopped because this computer would take minutes
 * over the photo, as a graphics provider that would not start leaves the
 * processor to do it. `seconds` is the runner's projection of the whole run.
 */
export function boostTooSlow(
  path: string,
  seconds: number,
  scale?: number,
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  const verb = scale === 1 ? 'sharpen' : 'boost'
  const machine = platform === 'win32' ? 'PC' : platform === 'darwin' ? 'Mac' : 'computer'
  const m = Math.max(1, Math.round(seconds / 60))
  return new ForgeError({
    code: 'boost-too-slow',
    title: `Too slow to ${verb}`,
    detail: `${displayName(path)} would take about ${m} ${m === 1 ? 'minute' : 'minutes'} to ${verb} on this ${machine}.`,
    hint: 'Try a smaller photo.',
  })
}

export function resizeTooLarge(path: string, size: Size): ForgeError {
  return new ForgeError({
    code: 'resize-too-large',
    title: 'Too large to resize to',
    detail: `${displayName(path)} would be ${size.width} × ${size.height}.`,
    hint: 'Resize works up to 16,384 px a side and 100 megapixels.',
  })
}

/**
 * The keys that put a screenshot straight on the clipboard. Linux has no one
 * shortcut: each desktop picks its own.
 */
const SCREENSHOT_KEYS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '⌃⇧⌘4',
  win32: 'Win+Shift+S',
}

/** `forge clip` with no picture copied. `holds` says what is there instead. */
export function noClipboardImage(
  holds: 'text' | 'nothing',
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  const keys = SCREENSHOT_KEYS[platform]
  return new ForgeError({
    code: 'no-clipboard-image',
    title: 'No image',
    detail:
      holds === 'text' ? 'The clipboard holds text, not a picture.' : 'The clipboard is empty.',
    hint:
      keys === undefined
        ? 'Copy a picture or a screenshot, then run forge clip again.'
        : `Copy a picture, or take a screenshot with ${keys}, then run forge clip again.`,
  })
}

export function clipboardUnavailable(platform: NodeJS.Platform = process.platform): ForgeError {
  return new ForgeError({
    code: 'clipboard-unavailable',
    title: 'No clipboard',
    detail:
      platform === 'linux'
        ? 'Forge reads the clipboard of a Wayland or X11 desktop, and not over SSH.'
        : 'Forge reads the clipboard on macOS, Windows and Linux, and not over SSH.',
  })
}

/**
 * Linux has no clipboard command of its own: Wayland's is in the wl-clipboard
 * package, X11's is xclip. `tool` is the package this desktop needs.
 */
export function clipboardToolMissing(tool: 'wl-clipboard' | 'xclip'): ForgeError {
  return new ForgeError({
    code: 'clipboard-tool-missing',
    title: `Clipboard needs ${tool}`,
    detail: `Forge reaches the clipboard through ${tool}, and it is not on this computer.`,
    short: `${tool} is not on this computer`,
    hint: `Install it with sudo apt install ${tool} (or your distribution's package manager), then try again.`,
  })
}

export function nothingToUndo(): ForgeError {
  return new ForgeError({
    code: 'nothing-to-undo',
    title: 'Nothing to undo',
    detail: 'No copied image has been changed yet.',
  })
}

/**
 * `/compress` promises a smaller file. One another tool already squeezed, or
 * a JPEG asked for more quality than it was saved at, comes out bigger, so
 * nothing is written. `searched` is the target-size search finding nothing
 * smaller at any quality: there is no lower quality left to suggest.
 */
export function cannotCompressMore(
  path: string,
  before: number,
  after: number,
  searched = false,
): ForgeError {
  const name = displayName(path)
  if (searched) {
    return new ForgeError({
      code: 'cannot-compress-more',
      title: 'Cannot compress more',
      detail: `${name} is no smaller even at the lowest quality, so nothing was written.`,
      short: 'nothing written',
    })
  }
  const outcome =
    after > before
      ? `would grow from ${formatBytes(before)} to ${formatBytes(after)}`
      : `would stay at ${formatBytes(before)}`
  return new ForgeError({
    code: 'cannot-compress-more',
    title: 'Cannot compress more',
    detail: `${name} ${outcome}, so nothing was written.`,
    short: 'nothing written',
    hint: 'Try a lower --quality.',
    shellHint: 'Try a lower quality.',
  })
}

/**
 * Compress to a size the file already fits: re-encoding would only lose
 * quality for nothing, so nothing is written (video spec §3.3).
 */
export function alreadySmallEnough(path: string, bytes: number, target: number): ForgeError {
  return new ForgeError({
    code: 'cannot-compress-more',
    title: 'Already small enough',
    detail: `${displayName(path)} is ${formatBytes(bytes)}, already under ${formatBytes(target)}, so nothing was written.`,
    short: 'already under that size',
  })
}

/**
 * `--bitrate` for a WAV, AIFF or FLAC: they keep every sample, so there is no
 * bitrate to choose. Written anyway, the file was a copy named `-96k`.
 */
export function losslessBitrate(target: FormatId): ForgeError {
  const label = FORMATS[target].label
  return new ForgeError({
    code: 'unsupported-operation',
    title: `Cannot set a bitrate for ${label}`,
    detail: `${label} keeps every sample, so it has no bitrate to choose.`,
    hint: 'Choose a smaller format with it, such as M4A:  --to m4a --bitrate 96k',
  })
}

export function nothingToTrim(path: string): ForgeError {
  return new ForgeError({
    code: 'nothing-to-trim',
    title: 'Nothing to trim',
    detail: `${displayName(path)} has no empty edges.`,
    short: 'no empty edges',
  })
}

/**
 * Trim, crop and rotate work on one picture. `pages` is set for a file of
 * pages (a multi-page TIFF), which is not an animation and is not called one.
 */
function onePictureOnly(
  code: ErrorCode,
  verb: string,
  doing: string,
  path: string,
  pages?: number,
): ForgeError {
  const name = displayName(path)
  return new ForgeError({
    code,
    title: pages ? `Cannot ${verb} a file of ${pages} pages` : `Cannot ${verb} an animation`,
    detail: pages
      ? `${name} has ${pages} pages; ${doing} works on single images.`
      : `${name} is animated; ${doing} works on still images.`,
  })
}

export function animatedTrim(path: string, pages?: number): ForgeError {
  return onePictureOnly('animated-trim', 'trim', 'trimming', path, pages)
}

/** `shape` is the label, `1:1`: the image already has it, so a crop would cut nothing. */
export function nothingToCrop(path: string, shape: string): ForgeError {
  return new ForgeError({
    code: 'nothing-to-crop',
    title: 'Nothing to crop',
    detail: `${displayName(path)} is already ${shape}.`,
    short: `already ${shape}`,
  })
}

export function animatedCrop(path: string, pages?: number): ForgeError {
  return onePictureOnly('animated-crop', 'crop', 'cropping', path, pages)
}

export function animatedRotate(path: string, pages?: number): ForgeError {
  return onePictureOnly('animated-rotate', 'rotate', 'rotating', path, pages)
}

/**
 * A video or sound file, and no ffmpeg to read or write it (video spec §3.7).
 * Nothing downloads by itself from the CLI or an agent: this says how.
 */
export function ffmpegMissing(
  path: string,
  platform: NodeJS.Platform = process.platform,
  /** Forge's own download (the video extension) is offered on this computer. */
  downloadable = false,
): ForgeError {
  const own = ffmpegInstall(platform)
  const how = downloadable
    ? `forge extensions add video (or ${own})`
    : platform === 'linux'
      ? `${own} (or your distribution's package manager)`
      : own
  return new ForgeError({
    code: 'ffmpeg-missing',
    title: 'Video and audio need ffmpeg',
    detail: `${displayName(path)} is a video or audio file, and ffmpeg is not on this computer.`,
    short: 'ffmpeg is not on this computer',
    hint: `Install it with ${how}, then run Forge again.`,
  })
}

/**
 * The ffmpeg found was built without every encoder Forge can write this
 * format with (a distribution's lean build: Fedora's ffmpeg-free has no
 * libx264 or libx265). Said before ffmpeg runs, naming what it looked for.
 */
export function encoderMissing(
  target: FormatId,
  missing: {
    /** The kind of encoder wanted, as people say it: "H.264", "Opus or Vorbis". */
    codec: string
    /** The encoders looked for, in the order they are tried. */
    encoders: readonly string[]
    /** The sound of a video format, rather than its picture. */
    sound?: boolean
  },
  platform: NodeJS.Platform = process.platform,
): ForgeError {
  const label = FORMATS[target].label
  // Said as letters: an H.264, an HEVC, an MP3, an Opus; a VP9.
  const an = /^[AEFHILMNORSX]/.test(missing.codec) ? 'an' : 'a'
  const names = missing.encoders
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? '')
  const them = names.length > 1 ? 'any of them' : 'it'
  const hint =
    platform === 'linux'
      ? "Install a full build of ffmpeg, then run Forge again. On Fedora, RPM Fusion's ffmpeg replaces ffmpeg-free."
      : platform === 'win32'
        ? `Install a full build of ffmpeg, such as gyan.dev's (${ffmpegInstall(platform)}), then run Forge again.`
        : `Install a full build of ffmpeg (${ffmpegInstall(platform)}), then run Forge again.`
  return new ForgeError({
    code: 'encoder-missing',
    title: `Your ffmpeg cannot write ${label}`,
    detail: `${label} needs ${an} ${missing.codec} encoder${missing.sound ? ' for its sound' : ''}: ${list}. Your ffmpeg was built without ${them}.`,
    short: `Your ffmpeg has no ${missing.codec} encoder`,
    hint,
  })
}

/**
 * The command that installs ffmpeg, in this OS's words: Homebrew on a Mac,
 * winget on Windows, apt on Linux.
 */
export function ffmpegInstall(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'winget install ffmpeg'
  if (platform === 'linux') return 'sudo apt install ffmpeg'
  return 'brew install ffmpeg'
}

/**
 * A conversion that threw something Forge did not name. When the system said
 * why (an errno, or the words sharp and ffmpeg pass on from it), that is the
 * error; only when nothing says more is it a generic "Conversion failed".
 * `format` is the source's, when known, so a cut-off file is named by it.
 */
export function conversionFailed(path: string, cause: unknown, format?: FormatId): ForgeError {
  return failureOf(path, cause, format) ?? genericFailure(path, cause)
}

function genericFailure(path: string, cause: unknown): ForgeError {
  return new ForgeError({
    code: 'conversion-failed',
    title: 'Conversion failed',
    detail: `${displayName(path)} could not be converted.`,
    hint: 'Run again with --debug for the underlying error.',
    // The shell has no --debug of its own; the command line does.
    shellHint: 'Run the same conversion with forge --debug from the command line to see why.',
    cause,
  })
}

/** What sharp and ffmpeg say when the file they read stops short or is garbled. */
const CUT_OFF = /premature end|truncated|unexpected end of|libpng read error|corrupt/i

function failureOf(path: string, cause: unknown, format?: FormatId): ForgeError | undefined {
  const errno = (cause as NodeJS.ErrnoException | null)?.code
  const said = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  // The file the system refused, when it says: the output, not the source.
  const where = (cause as NodeJS.ErrnoException | null)?.path
  const output = typeof where === 'string' ? where : undefined
  if (
    errno === 'ENOSPC' ||
    errno === 'EDQUOT' ||
    /no space left on device|quota exceeded/i.test(said)
  ) {
    return diskFull(path, cause, output)
  }
  if (errno === 'ENAMETOOLONG' || /file name too long/i.test(said)) {
    return nameTooLong(output ?? path, cause, output === undefined)
  }
  if (output !== undefined && errno !== undefined && PERMISSION_CODES.has(errno)) {
    return outputPermissionDenied(output, cause)
  }
  if (output !== undefined && errno === 'ENOTDIR') return outputInvalid(output, cause)
  if (CUT_OFF.test(said)) {
    return format ? corruptFormatSource(path, format, cause) : corruptSource(path, cause)
  }
  return undefined
}

/** `output` is the file that could not be written, when the system says which. */
export function diskFull(path: string, cause?: unknown, output?: string): ForgeError {
  return new ForgeError({
    code: 'disk-full',
    title: 'Disk full',
    detail:
      output !== undefined
        ? `There is no space left to write ${displayName(output)}.`
        : `${displayName(path)} could not be converted: no disk space left.`,
    short: 'The disk is full.',
    hint: 'Free up disk space, or choose a different --output.',
    shellHint: 'Free up disk space, or choose a different folder.',
    cause,
  })
}

/** A name longer than the disk takes: an `-o` of 300 characters, say. */
export function nameTooLong(path: string, cause?: unknown, isSource = false): ForgeError {
  const detail = isSource
    ? `${displayName(path)} could not be converted: the name to write it under is too long.`
    : `${displayName(path)} is too long to write.`
  return new ForgeError({
    code: 'path-too-long',
    title: 'Name too long',
    detail,
    short: isSource
      ? 'The name to write is too long.'
      : `${displayName(path)} is too long to write.`,
    hint: 'Choose a shorter name with --output.',
    shellHint: 'Choose a shorter name.',
    cause,
  })
}

/** Transcribe (spec 2026-10-17-transcribe-design): a video or sound file with nothing to hear. */
export function noSound(path: string): ForgeError {
  return new ForgeError({
    code: 'no-sound',
    title: 'Nothing to transcribe',
    detail: `${displayName(path)} has no sound.`,
  })
}

/** Clean up audio or Even out loudness asked of a video with no sound (the app hides those rows). */
export function noSoundToEdit(path: string): ForgeError {
  return new ForgeError({
    code: 'no-sound',
    title: 'No sound',
    detail: `${displayName(path)} has no sound.`,
    short: 'no sound',
  })
}

/** The source was overwritten or grew or shrank while it was read: what was made is not of it. */
export function sourceChanged(path: string): ForgeError {
  return new ForgeError({
    code: 'source-changed',
    title: 'File changed',
    detail: `${displayName(path)} changed while converting, so nothing was written.`,
    short: 'changed while converting',
  })
}

/**
 * A file Apple's speech recogniser cannot open (MKV and WebM, until transcribe
 * can use ffmpeg). Off a Mac it is whisper that hears, through ffmpeg, so any
 * video or sound ffmpeg reads is one it takes.
 */
export function untranscribable(
  path: string,
  platform: NodeJS.Platform = process.platform,
  /** Which recogniser refused it; by default Apple's on a Mac. An Intel Mac hears through whisper. */
  engine: 'apple' | 'whisper' = platform === 'darwin' ? 'apple' : 'whisper',
): ForgeError {
  if (engine === 'whisper') {
    return new ForgeError({
      code: 'unsupported-source',
      title: 'Cannot transcribe this file',
      detail: `${displayName(path, platform)} cannot be read by whisper.`,
      hint: 'Video and sound files can be transcribed.',
    })
  }
  return new ForgeError({
    code: 'unsupported-source',
    title: 'Cannot transcribe this file',
    detail: `${displayName(path)} cannot be read by Apple's speech recogniser.`,
    // Any other video or sound reaches it through ffmpeg (engines/transcribe.ts).
    hint: 'MP4, MOV, M4A, MP3, WAV and AIFF can be transcribed; with ffmpeg (brew install ffmpeg), any video or sound file.',
  })
}

/** The recogniser has no model for the language asked for: Apple's on a Mac, whisper elsewhere. */
export function languageUnsupported(
  language: string,
  platform: NodeJS.Platform = process.platform,
  engine: 'apple' | 'whisper' = platform === 'darwin' ? 'apple' : 'whisper',
): ForgeError {
  const who = engine === 'apple' ? "Apple's speech recogniser" : 'The whisper extension'
  return new ForgeError({
    code: 'language-unsupported',
    title: 'Language not supported',
    detail: `${who} does not support ${language}.`,
    hint: 'Pass another with --language, for example --language en-US.',
  })
}

/** A link Forge cannot use or fetch: private, gone, a playlist, live. `detail` says which. */
export function linkUnavailable(
  detail: string,
  cause?: unknown,
  {
    title = 'Cannot use this link',
    ...advice
  }: { title?: string; hint?: string; shellHint?: string } = {},
): ForgeError {
  return new ForgeError({
    code: 'link-unavailable',
    title,
    detail,
    ...advice,
    ...(cause === undefined ? {} : { cause }),
  })
}

/** No helper, an Intel Mac or a macOS before 26: transcribe is not there. */
export function transcribeUnavailable(reason: string): ForgeError {
  return new ForgeError({
    code: 'transcribe-unavailable',
    title: 'Transcribe is not available',
    detail: reason,
  })
}

/**
 * Nothing here reads the text of a picture or PDF (spec 2026-10-23-extract-text-design
 * §3.4, §6): Apple's reader (macOS 26) is not here, and the read-text
 * extension is not installed. Where the extension is offered it says so, as
 * HEIC's does; elsewhere (a chip with no build) the Mac's words stand.
 */
export function readUnavailable(offered = false): ForgeError {
  if (offered)
    return new ForgeError({
      code: 'read-unavailable',
      title: 'Reading text is not available',
      detail: "Reading text needs Forge's free read-text extension.",
      short: 'Needs the read-text extension.',
      hint: 'Install it with: forge extensions add read-text',
      shellHint: 'Open /extensions to install it.',
    })
  return new ForgeError({
    code: 'read-unavailable',
    title: 'Reading text is not available',
    detail: 'Reading text needs macOS 26 or later.',
    short: 'Reading text needs macOS 26 or later.',
  })
}

/** Vision found no text: nothing is written (§3.4). */
export function noText(path: string): ForgeError {
  const name = displayName(path)
  return new ForgeError({
    code: 'no-text',
    title: 'No text found',
    detail: `No text found in ${name}.`,
    short: `No text found in ${name}.`,
  })
}

/** The recogniser heard no words (a tone, silence): nothing is written, as with `noText`. */
export function noSpeech(path: string): ForgeError {
  const name = displayName(path)
  return new ForgeError({
    code: 'no-speech',
    title: 'No speech found',
    detail: `No speech found in ${name}.`,
    short: `No speech found in ${name}.`,
  })
}

/**
 * The last resort: something threw that isn't a `ForgeError` and has no
 * specific, well-worded constructor above — an unanticipated failure shape
 * rather than a plain "this file could not be read". A caller that only
 * knows how to render a `ForgeError` (the shell's history blocks, in
 * particular) must never be left with nothing to show for it, so this wraps
 * whatever was thrown into one, carrying its message for whatever that's
 * worth and keeping `cause` for `--debug` — without ever surfacing a raw
 * stack trace to the user (spec §11).
 */
export function unexpectedError(cause: unknown): ForgeError {
  return new ForgeError({
    code: 'unexpected',
    title: 'Something went wrong',
    detail: cause instanceof Error ? cause.message : String(cause),
    hint: 'This was not expected. Try again — if it keeps happening, it may be worth reporting.',
    cause,
  })
}

/**
 * Returns display lines rather than printing, so the core stays free of stdout.
 * The symbol is paired with a word so the meaning survives a monochrome terminal.
 */
export function renderError(e: ForgeError, opts: { debug?: boolean } = {}): string[] {
  const lines = [`✕ ${e.title}`]
  if (e.detail !== '') lines.push('', `  ${e.detail}`)
  const cause =
    e.cause instanceof Error
      ? (e.cause.stack ?? e.cause.message)
      : typeof e.cause === 'string'
        ? e.cause
        : undefined
  const shown = opts.debug === true && cause !== undefined
  // Under --debug the cause is shown, so a hint to run with --debug is not.
  if (e.hint && !(shown && e.hint.includes('--debug'))) lines.push('', `  ${e.hint}`)
  if (shown) lines.push('', `  ${cause}`)
  return lines
}

/**
 * The site wants a signed-in browser (spec 2026-12-04-video-links-design
 * §5): Instagram, mostly. `tried`: the browser whose sign-in was already
 * used, and the site still asked.
 */
export function linkSignIn(site: string, tried?: SignInBrowser): ForgeError {
  return new ForgeError({
    code: 'link-sign-in',
    title: 'Cannot get this video',
    detail: tried ? `${site} still wants you signed in.` : `${site} wants you signed in.`,
    hint: tried
      ? `Sign in to ${site} in ${browserName(tried)}, then try again.`
      : "Pass --cookies-from-browser chrome (or safari, firefox, brave, edge) to use that browser's sign-in.",
    ...(tried
      ? { shellHint: `Sign in to ${site} in ${browserName(tried)}, then paste the link again.` }
      : {}),
  })
}

/** The browser's sign-in could not be read: Safari's needs Full Disk Access for the terminal. */
export function linkSignInBlocked(browser: SignInBrowser, terminal?: string): ForgeError {
  return new ForgeError({
    code: 'link-sign-in-blocked',
    title: `Cannot use ${browserName(browser)}’s sign-in`,
    detail:
      browser === 'safari'
        ? `${terminal ?? 'Your terminal'} needs Full Disk Access.`
        : `${browserName(browser)}’s sign-in could not be read.`,
    hint:
      browser === 'safari'
        ? 'Allow your terminal in System Settings → Privacy & Security → Full Disk Access.'
        : `Quit ${browserName(browser)} and try again, or pass another browser.`,
  })
}
