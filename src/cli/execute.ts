import { basename, dirname, extname, resolve } from 'node:path'
import {
  boostAction,
  extensionTargetError,
  removeBackgroundAction,
} from '../core/actions/extension.js'
import { ACTIONS, compressAction, convertAction, unavailableReason } from '../core/actions/index.js'
import { compressedFormat, planMediaEdit } from '../core/actions/media.js'
import { mergesToPdf } from '../core/actions/merge.js'
import { planEdit } from '../core/actions/resize.js'
import { everyNCuts, everyPageCuts } from '../core/actions/split.js'
import { formatMatrix, rasterises, targetIdsFor } from '../core/capabilities.js'
import {
  encryptedSource,
  extensionMissing,
  type ForgeError,
  invalidArguments,
  invalidSplitPoint,
  isForgeError,
  nothingToSplit,
  unsupportedCompress,
  unsupportedOperation,
  unsupportedTarget,
} from '../core/errors.js'
import { type PlanEvent, runPlan } from '../core/execute-jobs.js'
import { boostScaleRefusal, removeBackgroundTargetRefusal } from '../core/extension-targets.js'
import { finishedOf, finishNotice, type Notice } from '../core/finish-notice.js'
import { FORMATS, formatsWithExtension, primaryExtension } from '../core/formats.js'
import { looksLikeDirectory, rasterOutputPaths, resolveOutputPath } from '../core/output-path.js'
import { buildPlan } from '../core/plan.js'
import { probeFiles } from '../core/probe-report.js'
import {
  configJson,
  errorJson,
  extensionsJson,
  formatsJson,
  probeJson,
  runJson,
} from '../core/report-data.js'
import { editTargetRefusal, keptFormat } from '../core/resize.js'
import { type InputFailure, resolveInputs } from '../core/resolve.js'
import type { RunSummary } from '../core/run.js'
import { clockOf } from '../core/timecode.js'
import type {
  ConvertOptions,
  DocumentInfo,
  FormatId,
  ImageInfo,
  Job,
  MediaInfo,
  MediaOptions,
  SourceInfo,
} from '../core/types.js'
import { editsLockedPdfs, type LockNeeds, needsPasswordFor } from '../engines/pdf-lock.js'
import { unlocks } from '../engines/pdfium.js'
import type { ReadEvent, TranscribeEvent } from '../engines/transcribe.js'
import { VERSION } from '../shell/theme.js'
import { displayName } from '../utils/display-path.js'
import type {
  CompressIntent,
  ConvertIntent,
  EditIntent,
  ExtensionOpIntent,
  Intent,
  PageOpIntent,
  PresetIntent,
} from './args.js'
import type { ConfigIntent } from './config-command.js'
import { hasLinks } from './link-inputs.js'
import {
  reportBatch,
  reportFailures,
  reportFormats,
  reportPageOp,
  reportProbe,
  reportSingle,
} from './report.js'
import { readPassword } from './stdin.js'

export interface ExecuteResult {
  exitCode: 0 | 1 | 2
  stdout: string[]
  stderr: string[]
  /** A run's notice, posted by src/index.ts if it ran long and the person went elsewhere. */
  notice?: Notice
}

/** The mode a run's notice names, as home's tabs say it; a preset by its name. */
function noticeVerb(intent: RunnableIntent): string {
  if (intent.kind === 'preset') return intent.name
  if (intent.kind === 'pageop') return 'PDF'
  if (intent.kind === 'compress') return 'Compress'
  if (intent.kind === 'convert') return 'Convert'
  return 'Edit'
}

export interface BatchProgress {
  /** 0 on the first call, marking the batch's start. */
  completed: number
  total: number
}

export interface ExecuteOptions {
  /**
   * Where a video link's result goes when no output is named: the current
   * folder for the CLI; the MCP server passes Downloads.
   */
  linkOutput?: string
  /** `forge update`, as npm starts: npm reports no progress, so the caller can show a spinner. */
  onInstalling?: (version: string) => void
  /**
   * Whether a password may be asked for (prompt or --password-stdin). Default
   * true. The MCP server passes false: its stdin is the protocol stream, so
   * reading it would corrupt the session (spec §3.5, "there is no prompt").
   */
  interactive?: boolean
  /**
   * Called only for a batch (more than one job) and only driven by real
   * job:done / job:error events — never a fabricated percentage. execute()
   * itself never prints; this callback is how src/index.ts, the only layer
   * allowed to write to a stream, gets the data to do so.
   */
  onProgress?: (progress: BatchProgress) => void
  /**
   * Called during a target-size search with a human-readable position, e.g.
   * `150 dpi · attempt 3 of 8`, or `3 of 50 searched` for a batch.
   *
   * A status string rather than a spinner, so this file stays ignorant of how
   * — or whether — anything is drawn; `src/index.ts` owns that and gates it on
   * a real terminal. Every number in the string is a real index in a bounded
   * sequence, never an invented percentage (invariant 7).
   */
  onSearch?: (status: string) => void
  /**
   * A video's or sound file's encode, where it has got to: "0:14 of 0:38",
   * from a true total (video spec §3.6). One file at a time only.
   */
  onEncode?: (status: string) => void
  /**
   * A video link's download, in yt-dlp's own bytes ("12.4 of 39.7 MB");
   * undefined once it is in (video links spec §6).
   */
  onLinkDownload?: (status: string | undefined) => void
  /**
   * `forge transcribe`: what it is doing ("reading text", "transcribing")
   * from the moment it starts, and each fact the helper reports — a page of
   * a PDF, the minutes heard, the part of the notes. No made-up numbers
   * (invariant 7); `fact` is empty until the helper says something.
   */
  onTranscribe?: (label: string, fact: string) => void
  /**
   * Render as one JSON document on stdout instead of text (spec §3.2). Under
   * --json, stdout carries exactly that document and stderr carries nothing.
   */
  json?: boolean
  /** Real byte counts while an extension downloads (`forge extensions add`). */
  onDownload?: (done: number, total: number) => void
  /** Stops the run: no job starts, and a child in flight is killed with nothing written. */
  signal?: AbortSignal
  /**
   * Draw true-colour swatches in `forge palette` and `forge scale` output.
   * src/index.ts sets it for a TTY stdout without NO_COLOR; off otherwise, so
   * piped output is plain text.
   */
  colour?: boolean
  /** `forge clip`'s clipboard and folders; the real ones unless a test gives its own. */
  clip?: import('./clip-command.js').ClipDeps
}

/** The intents that convert, compress or edit files: everything `runIntent` accepts. */
export type RunnableIntent =
  | ConvertIntent
  | CompressIntent
  | PageOpIntent
  | ExtensionOpIntent
  | EditIntent
  | PresetIntent

/**
 * What a run did, as data. `renderRun` turns it into text or JSON, and
 * `src/mcp/tools.ts` into an MCP result. It is one object so the three cannot
 * drift. `failures` holds every refusal and failure, in the order the text
 * reporter prints them.
 */
export interface RunReport extends RunSummary {
  kind: RunnableIntent['kind']
}

/**
 * The exit-code contract (spec §3.4). If the same flags could succeed on a
 * different file, it is 1. If the command itself is wrong, it is 2. The only
 * failure that is the command's own fault is `invalid-arguments`.
 */
export function exitCodeFor(failures: InputFailure[]): 0 | 1 | 2 {
  if (failures.length === 0) return 0
  return failures.some((f) => f.error.code === 'invalid-arguments') ? 2 : 1
}

/**
 * Turns a `PageOpIntent` into the `values` shape each action's `plan()`
 * expects (see `core/actions/*.ts`). This is the one place both of the
 * CLI's page-boundary conversions happen: `--split at=` is 1-based cut
 * points as the user typed them, `cuts` is 0-based as `Job` holds them;
 * `--separate` is a boolean flag, but `extractAction.plan` reads the string
 * 'many' (it was designed for the shell's select option, whose choices are
 * string values).
 */
function pageOpValues(intent: PageOpIntent, sources: SourceInfo[]): Record<string, unknown> {
  if (intent.action === 'merge') return {}
  if (intent.action === 'rotate') return { degrees: intent.rotate }
  if (intent.action === 'extract') {
    return { pages: intent.pages, separate: intent.separate ? 'many' : 'one' }
  }
  if (intent.action === 'delete') return { pages: intent.pages }

  // action === 'split'
  const doc = sources.find((s): s is DocumentInfo => s.kind === 'document')
  const pageCount = doc?.pages ?? 0
  const spec = intent.split
  if (!spec) {
    throw invalidArguments('--split needs a mode: every-page, every=N or at=N,N.')
  }
  if (spec.mode === 'every-page') return { cuts: everyPageCuts(pageCount) }
  if (spec.mode === 'every-n') {
    const cuts = everyNCuts(pageCount, spec.n)
    if (cuts.length === 0 && doc) throw nothingToSplit(doc.path, pageCount, spec.n)
    return { cuts }
  }

  // spec.mode === 'points' — validated here, the same way parseRanges
  // validates ranges: out of bounds is an error naming the page count, never
  // a silent clamp (cutsToRanges, downstream, would otherwise just drop it).
  const last = Math.max(pageCount - 1, 0)
  for (const n of spec.after) {
    if (!Number.isInteger(n) || n < 1 || n > last) {
      throw invalidSplitPoint(n, doc ? displayName(doc.path) : 'The document', pageCount)
    }
  }
  return { cuts: spec.after.map((n) => n - 1) }
}

/**
 * Asks for the password at most once per run, then hands the same answer to
 * every encrypted source. Stdin carries one line and is let go after it, so a
 * second read would wait on a stream that has already finished; a prompt per
 * file would be a nuisance besides. Nothing is asked until the first encrypted
 * source needs it (invariant 8 — never for a file that is not encrypted).
 *
 * An empty stdin means no password was given at all, so it becomes
 * `undefined` and the caller reports the missing-password hint, not
 * "That password didn't open it".
 */
function passwordOnce(stdin: boolean, interactive: boolean): () => Promise<string | undefined> {
  let answer: Promise<string | undefined> | undefined
  return () => {
    if (!interactive) return Promise.resolve(undefined)
    answer ??= readPassword({ stdin }).then((p) => (stdin && p === '' ? undefined : p))
    return answer
  }
}

const PAGE_OPS: ReadonlySet<Job['op']> = new Set(['merge', 'split', 'extract', 'delete', 'rotate'])

/**
 * The password for the locked PDFs a page operation or Compress changes, on a
 * Mac (engines/pdf-lock.ts). Asked once, and only when a locked file needs it:
 * to open at all, or because its lock forbids this change (then the owner's
 * password). Off a Mac nothing is asked: the engine refuses with the way that
 * works there.
 */
async function lockedPassword(
  sources: readonly SourceInfo[],
  intent: { password?: string; passwordStdin?: boolean },
  opts: ExecuteOptions,
  needs: LockNeeds,
): Promise<string | undefined> {
  if (intent.password !== undefined) return intent.password
  const locked = sources.filter((s) => s.kind === 'document' && s.encrypted)
  if (locked.length === 0 || !editsLockedPdfs()) return undefined
  const ask = passwordOnce(intent.passwordStdin ?? false, opts.interactive ?? true)
  for (const s of locked) if (await needsPasswordFor(s.path, needs)) return ask()
  return undefined
}

/**
 * Builds one rasterisation job for one encrypted-or-not document source:
 * prompts for a password only when the source is actually encrypted
 * (invariant 8 — never for a file that is not), then hands the actual
 * planning — page selection, resolution, and the per-page zero-padded
 * output names — to `convertAction.plan()`, the one place that logic lives
 * (`core/actions/convert.ts`, shared with the shell's own page/resolution
 * steps). This function's own job is the CLI-specific part `plan()` cannot
 * do itself: reading a password from the terminal or stdin, which `core/`
 * must never do (invariant 1), and folding the result into `options` —
 * `plan()` has no password field by design (there is no `--password` flag
 * to source one from, and the shell has none either, spec §8).
 *
 * Returns a failure instead of throwing for anything a user could cause
 * (a bad password, an out-of-range page): `execute()` collects these the
 * same way `resolveInputs` and `buildPlan` already report theirs, so one bad
 * PDF in a batch does not abort the rest.
 */
async function buildRasterJob(
  source: DocumentInfo,
  intent: {
    target: FormatId
    output?: string
    dpi?: number
    pages?: string
    passwordStdin?: boolean
    password?: string
    /**
     * Carries every `ConvertOptions` field the user set — `--background`,
     * `--quality`, `--keep-metadata`. Each one is forwarded into `plan()`
     * below; a field left out here is a flag that works for an image source
     * and silently does nothing for a document, which is exactly the defect
     * `--background` had before this.
     */
    options: ConvertOptions
  },
  askPassword: () => Promise<string | undefined>,
  /**
   * The root this source was scanned under, when `--recursive` found it
   * inside one. Threaded through so `rasterOutputPaths` recreates the source
   * tree under `--output` the same way `buildPlan` already does for an image.
   */
  sourceRoot?: string,
): Promise<{ job: Job } | { failure: { path: string; error: ForgeError } }> {
  let password: string | undefined
  if (source.encrypted && !(await unlocks(source.path, ''))) {
    // Never for an unencrypted file, nor for a locked one that opens without
    // a password (it only limits changes) — asking would be a prompt nobody
    // expected and, worse, a password nothing is actually locked with.
    password = intent.password ?? (await askPassword())
    // No --password-stdin and no terminal to ask on. Refuse now rather than
    // wait for input that cannot come. The hint names --password-stdin,
    // which is exactly what is missing.
    if (password === undefined) {
      return { failure: { path: source.path, error: encryptedSource(source.path) } }
    }
    // Any failure to open becomes "wrong password", not just PDFium's own
    // PASSWORD error code — deliberately: gating this whole block on
    // `source.encrypted` already means a wrong password is overwhelmingly
    // the real cause, and a genuinely malformed encrypted PDF still gets a
    // sensible message rather than a raw parse error. `unlocks` drops
    // whatever pdfium threw (invariant 8); the encrypted-source error
    // already says what to do differently.
    if (!(await unlocks(source.path, password))) {
      return {
        failure: { path: source.path, error: encryptedSource(source.path, { attempted: true }) },
      }
    }
  }

  let planned: Job[]
  try {
    // `intent.pages` is the raw --pages text (or absent, meaning "all") —
    // exactly the shape `convertAction`'s own `resolvePages` already parses
    // for a typed range, so it is passed through unparsed rather than
    // reparsed here. `destination` is a bare directory, matching what the
    // shell's own path picker always hands `plan()`; the CLI's `--output`
    // can also name an exact file, which has no meaning for a job that
    // writes more than one page, so it is a folder here; one page out takes
    // the file name below.
    planned = convertAction.plan([source], {
      target: intent.target,
      background: intent.options.background,
      keepMetadata: intent.options.keepMetadata,
      dpi: String(intent.dpi ?? 150),
      ...(intent.options.quality === undefined ? {} : { quality: intent.options.quality }),
      ...(intent.pages === undefined ? {} : { pages: intent.pages }),
      ...(intent.output === undefined || !looksLikeDirectory(intent.output)
        ? {}
        : { destination: intent.output }),
      ...(sourceRoot === undefined ? {} : { sourceRoot }),
    })
  } catch (e) {
    if (!isForgeError(e)) throw e
    return { failure: { path: source.path, error: e } }
  }

  const job = planned[0]
  if (job?.op !== 'convert') {
    // A programmer error, not a user error: convertAction.plan() is
    // documented to return exactly one convert job for one document source.
    throw new Error(`convertAction.plan() did not return a convert job for ${source.path}`)
  }
  // plan() has no password field to fill in (see the note above) — this is
  // the one field this function adds on top of what it returned.
  if (password !== undefined) job.options.password = password
  // `-o` names a file: one page out is that file, as for any one-output
  // conversion (spec §9); several are numbered after it, beside it
  // (`pages.png` → `pages-1.png`…), never a folder of that name.
  if (intent.output !== undefined && !looksLikeDirectory(intent.output)) {
    job.outputs =
      job.outputs.length === 1
        ? [resolve(intent.output)]
        : rasterOutputPaths(resolve(intent.output), job.options.pages ?? [], intent.target)
  }
  return { job }
}

/**
 * Turns `runPlan`'s events into the two callbacks `src/index.ts` draws from.
 * Shared by the compress and convert paths, so a target-size search reports
 * the same way whichever flag asked for it. The rung is named as well as the
 * attempt: without it a search that drops from 150 to 120 dpi looks like the
 * counter restarting for no reason.
 */
function reportEvents(opts: ExecuteOptions, batch: boolean): (event: PlanEvent) => void {
  return (event) => {
    if (event.type === 'search:attempt') {
      // A single file's search reports its real position. In a batch several
      // searches run at once (spec §4.4), and their attempt counters would
      // interleave into one number jumping about, so a batch reports finished
      // files instead (below).
      if (!batch) {
        opts.onSearch?.(
          event.rung.dpi === undefined
            ? `attempt ${event.attempt} of ${event.of}`
            : `${event.rung.dpi} dpi · attempt ${event.attempt} of ${event.of}`,
        )
      }
      return
    }
    if (event.type === 'search:settled') {
      if (batch) opts.onSearch?.(`${event.completed} of ${event.total} searched`)
      return
    }
    if (!batch && event.type === 'job:phase' && event.progress.phase === 'time') {
      const p = event.progress
      const at = `${clockOf(p.done)} of ${clockOf(p.total)}`
      opts.onEncode?.(p.pass ? `pass ${p.pass.at} of ${p.pass.of} · ${at}` : at)
      return
    }
    if (batch && (event.type === 'job:done' || event.type === 'job:error')) {
      opts.onProgress?.({ completed: event.completed, total: event.total })
    }
  }
}

const nothingRan = (kind: RunReport['kind'], failures: InputFailure[]): RunReport => ({
  kind,
  results: [],
  failures,
  inputBytes: 0,
  outputBytes: 0,
})

/**
 * A page operation is never a batch of separate conversions — it is one
 * `Action` (Task 10) turning a fixed set of sources into a `Job`, the same
 * way the shell hub does. Resolved and probed like every other path, so a
 * missing file or an unreadable PDF is reported the same way.
 */
async function runPageOp(intent: PageOpIntent, opts: ExecuteOptions): Promise<RunReport> {
  const resolved = await resolveInputs(intent.inputs, { recursive: false })
  if (resolved.sources.length === 0) return nothingRan('pageop', resolved.failures)

  const action = ACTIONS.find((a) => a.id === intent.action)
  if (!action) throw new Error(`no action registered for "${intent.action}"`)

  /**
   * Some refusals are about *these files*: a JPEG handed to --merge, a split
   * point past the last page, a range that selects nothing. Those are failures
   * (exit 1), not usage errors, because the same flags would succeed on a
   * different file (spec §3.4).
   */
  const first = resolved.sources[0]?.path ?? ''
  // --merge takes pictures as well as PDFs, a page each; the hub's Merge
  // does not (see `mergesToPdf`).
  const merging = intent.action === 'merge'
  if (merging ? !mergesToPdf(resolved.sources) : !action.appliesTo(resolved.sources)) {
    const reason = merging
      ? resolved.sources.length < 2
        ? 'needs 2+ files'
        : 'PDFs and images only'
      : (unavailableReason(action, resolved.sources) ?? 'not available for these files')
    return nothingRan('pageop', [
      ...resolved.failures,
      { path: first, error: unsupportedOperation(intent.action, reason) },
    ])
  }

  let planned: Job[]
  try {
    planned = action.plan(resolved.sources, pageOpValues(intent, resolved.sources))
  } catch (e) {
    if (!isForgeError(e)) throw e
    return nothingRan('pageop', [...resolved.failures, { path: first, error: e }])
  }

  const password = await lockedPassword(resolved.sources, intent, opts, 'assembly')
  if (password !== undefined) {
    for (const job of planned) {
      if (PAGE_OPS.has(job.op)) (job as { password?: string }).password = password
    }
  }

  // `action.plan()` bypasses `buildPlan` — its one-source-one-target shape
  // does not fit merge's several sources or split's several outputs — but
  // `runPlan` is arity-agnostic, so the write-safety rules arrive for free
  // rather than having to be applied here by hand.
  const outcome = await runPlan(planned, {
    force: intent.force,
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
  })
  return {
    kind: 'pageop',
    results: outcome.results,
    failures: [...resolved.failures, ...outcome.refusals, ...outcome.failures],
    inputBytes: outcome.inputBytes,
    outputBytes: outcome.outputBytes,
  }
}

/**
 * Compression keeps each file's own format, so there is no single target
 * for the whole batch — every source is its own. Planned per file and run
 * through the same `runPlan` every other path uses, so write safety, the
 * target-size search, concurrency and atomic writes are shared rather than
 * reimplemented.
 */
async function runCompress(intent: CompressIntent, opts: ExecuteOptions): Promise<RunReport> {
  const resolved = await resolveInputs(intent.inputs, { recursive: intent.recursive })

  // `-o x.webp` on a JPEG names another format: that is a conversion at this
  // quality or size, not a JPEG written under a WebP name.
  const named =
    intent.output === undefined || looksLikeDirectory(intent.output)
      ? []
      : formatsWithExtension(extname(intent.output))
  const target = named[0]
  // Compression writes a file's own format, but makes an AVI an MP4, a WAV
  // an M4A… `-o clip.avi` names the AVI itself, so it stays AVI (below)
  // rather than an MP4 written under an AVI name.
  const writes = (s: (typeof resolved.sources)[number]) =>
    s.kind === 'media' ? compressedFormat(s.format) : s.format
  if (
    target !== undefined &&
    resolved.sources.some((s) => !named.some((f) => f.id === s.format || f.id === writes(s)))
  ) {
    return runConvert(
      {
        kind: 'convert',
        inputs: intent.inputs,
        target: target.id,
        options: {
          ...intent.options,
          ...(intent.quality === undefined ? {} : { quality: intent.quality }),
        },
        force: intent.force,
        recursive: intent.recursive,
        debug: intent.debug,
        dpi: intent.dpi ?? 150,
        ...(intent.output === undefined ? {} : { output: intent.output }),
        ...(intent.maxBytes === undefined ? {} : { maxBytes: intent.maxBytes }),
        ...(intent.concurrency === undefined ? {} : { concurrency: intent.concurrency }),
      },
      opts,
    )
  }

  const jobs: Job[] = []
  const refusals: InputFailure[] = []
  for (const source of resolved.sources) {
    if (!compressAction.appliesTo([source])) {
      refusals.push({ path: source.path, error: unsupportedCompress(source) })
      continue
    }
    /**
     * `--output` reads the way it does for a conversion. A directory gets
     * the action's own `-small` name, nested under `--recursive` exactly as
     * `resolveOutputPath` nests a conversion; anything else is the file to
     * write. Several sources aimed at one file collide in `runPlan`'s
     * write-safety pass, which already says so plainly.
     */
    const explicitFile =
      intent.output !== undefined && !looksLikeDirectory(intent.output)
        ? resolve(intent.output)
        : undefined
    const destination =
      intent.output === undefined || explicitFile !== undefined
        ? dirname(source.path)
        : dirname(
            resolveOutputPath({
              sourcePath: source.path,
              target: source.format,
              output: intent.output,
              sourceRoot: resolved.roots.get(source.path),
            }),
          )
    const [planned] = compressAction.plan([source], {
      mode: intent.maxBytes === undefined ? 'quality' : 'size',
      ...(intent.quality === undefined ? {} : { quality: intent.quality }),
      // A video's or sound file's --cut, --mute, --bitrate… ride along.
      ...(intent.options.media ?? {}),
      destination,
    })
    if (planned?.op !== 'convert') continue
    if (explicitFile !== undefined) {
      planned.outputs = [explicitFile]
      if (named.some((f) => f.id === source.format) && planned.target !== source.format) {
        // Named as itself: an AVI can stay an AVI, smaller. A WAV cannot be
        // smaller as a WAV, which is why compress makes it an M4A.
        if (!FORMATS[source.format].lossy) {
          refusals.push({ path: source.path, error: unsupportedCompress(source) })
          continue
        }
        planned.target = source.format
      }
    }
    // A typed `--dpi` applies to both modes. It was originally threaded
    // only into the target-size search, so quality mode silently kept the
    // engine default and produced the same bytes whatever was passed.
    if (intent.dpi !== undefined) planned.options.dpi = intent.dpi
    jobs.push(planned)
  }

  const password = await lockedPassword(
    jobs.flatMap((j) => j.sources),
    intent,
    opts,
    'changes',
  )
  for (const job of jobs) {
    const [source] = job.sources
    if (
      job.op === 'convert' &&
      password !== undefined &&
      source?.kind === 'document' &&
      source.encrypted
    ) {
      job.options.password = password
    }
  }

  const batch = jobs.length > 1
  if (batch) opts.onProgress?.({ completed: 0, total: jobs.length })

  const outcome = await runPlan(jobs, {
    force: intent.force,
    ...(intent.concurrency === undefined ? {} : { concurrency: intent.concurrency }),
    ...(intent.maxBytes === undefined ? {} : { targetBytes: intent.maxBytes }),
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
    onEvent: reportEvents(opts, batch),
  })

  return {
    kind: 'compress',
    results: outcome.results,
    // `resolved.failures` first, as the conversion path orders them.
    failures: [
      ...resolved.failures,
      ...refusals,
      ...outcome.refusals,
      ...outcome.unreachable.map((u) => ({ path: u.job.sources[0].path, error: u.error })),
      ...outcome.failures,
    ],
    inputBytes: outcome.inputBytes,
    outputBytes: outcome.outputBytes,
  }
}

/**
 * `--boost` / `--remove-bg`. The extension is checked first and by itself: a
 * missing one is the command's problem, not each file's, and says how to fix
 * it once. Everything after that is the shared plan-and-run path, so write
 * safety and atomic writes are not reimplemented here.
 */
async function runExtensionOp(intent: ExtensionOpIntent, opts: ExecuteOptions): Promise<RunReport> {
  const kind = intent.kind
  const refusal =
    intent.op === 'remove-background' && intent.target !== undefined
      ? removeBackgroundTargetRefusal(intent.target)
      : undefined
  if (refusal) return nothingRan(kind, [{ path: '', error: refusal }])

  // Lazy: nothing in src/extensions loads unless one of these flags was given.
  const { installed } = await import('../extensions/paths.js')
  const ext = await installed(intent.op)
  if (!ext) {
    return nothingRan(kind, [{ path: '', error: extensionMissing(intent.op) }])
  }
  // A scale the installed runner does not make is also the command's problem.
  if (intent.op === 'boost' && intent.scale !== undefined) {
    const { assetFor, catalogEntry } = await import('../extensions/catalog.js')
    const entry = catalogEntry('boost')
    const latest = entry && assetFor(entry)?.version
    const tooOld = boostScaleRefusal(intent.scale, ext.version, latest)
    if (tooOld) return nothingRan(kind, [{ path: '', error: tooOld }])
  }

  const resolved = await resolveInputs(intent.inputs, { recursive: intent.recursive })
  const action = intent.op === 'boost' ? boostAction : removeBackgroundAction
  const jobs: Job[] = []
  const refused: InputFailure[] = []
  for (const source of resolved.sources) {
    if (!action.appliesTo([source])) {
      refused.push({
        path: source.path,
        error: unsupportedOperation(
          intent.op === 'remove-background'
            ? 'remove the background of'
            : intent.scale === 1
              ? 'sharpen'
              : 'boost',
          'it works on images, not documents',
          'Try an image such as a JPEG, PNG, WebP or HEIC file.',
        ),
      })
      continue
    }
    // Boost keeps the image's own format, as the shell's row does; a cutout needs PNG's alpha.
    const target =
      intent.target ??
      (intent.op === 'boost' && source.kind === 'image' ? keptFormat(source) : 'png')
    const wrongTarget = extensionTargetError(source, target)
    if (wrongTarget) {
      refused.push({ path: source.path, error: wrongTarget })
      continue
    }
    jobs.push(
      ...action.plan([source], {
        target,
        background: intent.options.background,
        keepMetadata: intent.options.keepMetadata,
        ...(intent.scale === undefined ? {} : { scale: intent.scale }),
        ...(intent.options.quality === undefined ? {} : { quality: intent.options.quality }),
        ...(intent.output === undefined ? {} : { output: intent.output }),
        roots: resolved.roots,
      }),
    )
  }

  const batch = jobs.length > 1
  if (batch) opts.onProgress?.({ completed: 0, total: jobs.length })
  // One at a time: the extension queue serialises the heavy part anyway, and
  // decoding several large images ahead of it would only hold memory.
  const outcome = await runPlan(jobs, {
    force: intent.force,
    concurrency: 1,
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
    onEvent: reportEvents(opts, batch),
  })
  return {
    kind,
    results: outcome.results,
    failures: [...resolved.failures, ...refused, ...outcome.refusals, ...outcome.failures],
    inputBytes: outcome.inputBytes,
    outputBytes: outcome.outputBytes,
  }
}

/**
 * `--trim` / `--crop` / `--resize` / `--width` / `--height`: images only,
 * planned by the same `planEdit` the shell uses and run through the shared
 * `runPlan`, so write safety and atomic writes are not reimplemented. The
 * engine places a box-less crop by attention, and refuses an over-limit size,
 * an empty trim or crop and an animated trim or crop per file at run time.
 */
/** The verb a refused media edit's title uses: cut or mute when that is all it asked, edit otherwise. */
function mediaVerb(media: MediaOptions | undefined): string {
  const asked = Object.keys(media ?? {})
  if (asked.length === 1 && (asked[0] === 'cut' || asked[0] === 'mute')) return asked[0]
  return 'edit'
}

/** What an edit asks of a picture, as its refusal's verb. A sound file has no picture. */
function pictureVerb(intent: EditIntent): string | undefined {
  if (intent.crop !== undefined) return 'crop'
  if (intent.resize !== undefined) return 'resize'
  if (intent.rotate !== undefined) return 'rotate'
  if (intent.media?.mute || intent.media?.fps !== undefined) return mediaVerb(intent.media)
  return undefined
}

/**
 * A video's or sound file's edit into `target`: one it converts to, and for
 * a picture's edit (crop, resize, rotate, mute, fps) one with a picture. A
 * crop written as an MP3 would be a sound file named for a crop.
 */
function mediaTargetRefusal(
  source: MediaInfo,
  target: FormatId,
  intent: EditIntent,
): ForgeError | undefined {
  const available = targetIdsFor(source)
  if (target !== source.format && !available.includes(target)) {
    return unsupportedTarget(source, FORMATS[target].label, available)
  }
  const verb = pictureVerb(intent)
  if (verb !== undefined && source.facts?.video && FORMATS[target].media === 'sound') {
    return unsupportedOperation(
      verb,
      `${FORMATS[target].label} is only sound, with no picture`,
      'Choose a video format, such as --to mp4.',
    )
  }
  return undefined
}

/** `--rotate` alone: a PDF's pages turn, as `forge doc.pdf --rotate 90` always did. */
const onlyRotates = (intent: EditIntent): boolean =>
  intent.rotate !== undefined &&
  !intent.trim &&
  intent.crop === undefined &&
  intent.resize === undefined &&
  intent.media === undefined

const isPdf = (source: SourceInfo): boolean => source.kind === 'document' && source.format === 'pdf'

async function runEdit(intent: EditIntent, opts: ExecuteOptions): Promise<RunReport> {
  const what =
    intent.crop !== undefined
      ? 'crop'
      : intent.resize !== undefined
        ? 'resize'
        : intent.rotate !== undefined && !intent.trim
          ? 'rotate'
          : 'trim'
  const resolved = await resolveInputs(intent.inputs, { recursive: intent.recursive })
  if (
    onlyRotates(intent) &&
    resolved.sources.length > 0 &&
    resolved.sources.every(isPdf) &&
    resolved.failures.length === 0
  ) {
    if (intent.output !== undefined || intent.target !== undefined) {
      const flag = intent.output !== undefined ? '--output' : '--to'
      return nothingRan('pageop', [
        {
          path: '',
          error: invalidArguments(
            `${flag} does not apply to rotating a PDF.`,
            'Page operations name their own outputs, beside the source. Rename the result afterwards.',
          ),
        },
      ])
    }
    return runPageOp(
      {
        kind: 'pageop',
        action: 'rotate',
        inputs: intent.inputs,
        rotate: intent.rotate,
        force: intent.force,
        debug: intent.debug,
        ...(intent.passwordStdin ? { passwordStdin: true } : {}),
        ...(intent.password === undefined ? {} : { password: intent.password }),
      },
      opts,
    )
  }
  const images: ImageInfo[] = []
  const media: MediaInfo[] = []
  const refused: InputFailure[] = []
  for (const source of resolved.sources) {
    if (source.kind === 'image' && intent.media === undefined) images.push(source)
    else if (source.kind === 'media' && !intent.trim) {
      // Muting, cropping or resizing a sound file would only copy it under a
      // name that says otherwise.
      const verb = source.facts?.video ? undefined : pictureVerb(intent)
      const target = intent.target ?? intent.named
      const asked = target === undefined ? undefined : mediaTargetRefusal(source, target, intent)
      if (asked) refused.push({ path: source.path, error: asked })
      else if (verb === undefined) media.push(source)
      else {
        refused.push({
          path: source.path,
          error: unsupportedOperation(
            verb,
            'it is only sound, with no picture',
            'Try a video, such as a MOV or MP4.',
          ),
        })
      }
    } else if (source.kind === 'image') {
      refused.push({
        path: source.path,
        error: unsupportedOperation(
          mediaVerb(intent.media),
          'it works on video and sound, not images',
          'Try a video or sound file, such as a MOV, MP4 or WAV.',
        ),
      })
    } else if (what === 'rotate' && isPdf(source)) {
      refused.push({
        path: source.path,
        error: unsupportedOperation(
          'rotate',
          'a PDF turns on its own, not with other files or edits',
          `Rotate it alone: forge ${basename(source.path)} --rotate ${intent.rotate}`,
        ),
      })
    } else {
      refused.push({
        path: source.path,
        error: unsupportedOperation(
          what,
          what === 'rotate'
            ? 'it works on images, video and PDFs, not other documents'
            : 'it works on images, not documents',
          'Try an image such as a JPEG, PNG, WebP or HEIC file.',
        ),
      })
    }
  }
  // `--to`, or `-o`'s extension: an image edit can only write an image
  // format. A video's edit is checked by the plan, as a conversion is:
  // `--crop 1:1 --to mp4` is a video's format and no image's. Before
  // anything is converted; the CLI and MCP both come through here.
  const target = intent.target ?? intent.named
  const refusal =
    target === undefined || images.length === 0 ? undefined : editTargetRefusal(target, what)
  if (refusal) return nothingRan(intent.kind, [{ path: '', error: refusal }])
  const mediaJobs = planMediaEdit(media, {
    ...(intent.download ? { download: true } : {}),
    ...(intent.media === undefined ? {} : { media: intent.media }),
    ...(intent.crop === undefined ? {} : { crop: intent.crop }),
    ...(intent.resize === undefined ? {} : { resize: intent.resize }),
    ...(intent.rotate === undefined ? {} : { rotate: intent.rotate }),
    ...(target === undefined ? {} : { target }),
    ...(intent.output === undefined ? {} : { output: intent.output }),
    roots: resolved.roots,
  })
  const imageJobs = planEdit(images, {
    trim: intent.trim,
    ...(intent.crop === undefined ? {} : { crop: intent.crop }),
    ...(intent.resize === undefined ? {} : { resize: intent.resize }),
    ...(intent.rotate === undefined ? {} : { rotate: intent.rotate }),
    ...(target === undefined ? {} : { target }),
    ...(intent.output === undefined ? {} : { output: intent.output }),
    roots: resolved.roots,
    background: intent.options.background,
    keepMetadata: intent.options.keepMetadata,
    ...(intent.options.quality === undefined ? {} : { quality: intent.options.quality }),
  })
  const jobs = [...imageJobs, ...mediaJobs]

  const batch = jobs.length > 1
  if (batch) opts.onProgress?.({ completed: 0, total: jobs.length })
  const outcome = await runPlan(jobs, {
    force: intent.force,
    ...(intent.concurrency === undefined ? {} : { concurrency: intent.concurrency }),
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
    onEvent: reportEvents(opts, batch),
  })
  return {
    kind: intent.kind,
    results: outcome.results,
    failures: [...resolved.failures, ...refused, ...outcome.refusals, ...outcome.failures],
    inputBytes: outcome.inputBytes,
    outputBytes: outcome.outputBytes,
  }
}

async function runConvert(intent: ConvertIntent, opts: ExecuteOptions): Promise<RunReport> {
  const resolved = await resolveInputs(intent.inputs, { recursive: intent.recursive })

  /**
   * A document source only takes this rasterising path when the target is
   * one `pdfiumEngine` actually writes — `--to pdf` (embedding, not
   * rasterising) stays on `buildPlan`'s existing one-output-per-source path.
   * `buildPlan` never sees these sources at all: it cannot express "many
   * outputs from one source", which is exactly what a multi-page render is.
   *
   * `format === 'pdf'` matters as much as `wantsRaster` does: pdfium only
   * ever reads `pdf`, so a docx/doc source can never actually be rasterised
   * regardless of the target. Without this, `forge report.docx --to jpeg`
   * was routed into `buildRasterJob` anyway and crashed instead of getting
   * the clean `unsupported-target` refusal `buildPlan` produces for it.
   */
  const isDocument = (s: SourceInfo): s is DocumentInfo =>
    s.kind === 'document' && s.format === 'pdf'
  const wantsRaster = rasterises(intent.target)
  const documentSources = wantsRaster ? resolved.sources.filter(isDocument) : []
  const otherSources = wantsRaster
    ? resolved.sources.filter((s) => !isDocument(s))
    : resolved.sources

  const documentJobs: Job[] = []
  const documentFailures: InputFailure[] = []
  const askPassword = passwordOnce(intent.passwordStdin ?? false, opts.interactive ?? true)
  for (const source of documentSources) {
    const built = await buildRasterJob(source, intent, askPassword, resolved.roots.get(source.path))
    if ('failure' in built) documentFailures.push(built.failure)
    else documentJobs.push(built.job)
  }
  const plan = await buildPlan({
    resolved: { sources: otherSources, failures: [], roots: resolved.roots },
    target: intent.target,
    options: intent.options,
    force: intent.force,
    ...(intent.output === undefined ? {} : { output: intent.output }),
  })

  /**
   * One write-safety pass over every job this run plans, whatever path
   * planned it — `runPlan` does it, over the union. Two independent passes
   * would each see only half the outputs, so a `doc.pdf` rasterising to
   * `doc-1.jpg` and a `doc-1.png` converting to the same name would collide
   * in neither (invariants 6 and 7). Document jobs go last so an ordinary
   * one-source-one-output conversion keeps the name it would have had alone.
   */
  const allJobs = [...plan.jobs, ...documentJobs]
  const isBatch = allJobs.length > 1
  if (isBatch) opts.onProgress?.({ completed: 0, total: allJobs.length })

  const outcome = await runPlan(allJobs, {
    force: intent.force,
    ...(intent.concurrency === undefined ? {} : { concurrency: intent.concurrency }),
    ...(intent.maxBytes === undefined ? {} : { targetBytes: intent.maxBytes }),
    ...(opts.signal === undefined ? {} : { signal: opts.signal }),
    onEvent: reportEvents(opts, isBatch),
  })

  return {
    kind: 'convert',
    results: outcome.results,
    failures: [
      ...resolved.failures,
      ...documentFailures,
      ...plan.failures,
      ...outcome.refusals,
      ...outcome.unreachable.map((u) => ({ path: u.job.sources[0].path, error: u.error })),
      ...outcome.failures,
    ],
    inputBytes: outcome.inputBytes,
    outputBytes: outcome.outputBytes,
  }
}

/**
 * `-o name.ext` says a format too. With no `--to`, an edit or an extension job
 * writes the format the name says; against `--to` it is refused, never written
 * as one format under another's name (04-edit #2, 08-breaker #8). A name whose
 * extension no format has (`out.bin`) is left alone. CLI only: MCP passes
 * `to` itself.
 */
function withOutputFormat(intent: RunnableIntent): RunnableIntent {
  if (intent.kind !== 'convert' && intent.kind !== 'edit' && intent.kind !== 'extension-op') {
    return intent
  }
  if (intent.output === undefined || looksLikeDirectory(intent.output)) return intent
  const ext = extname(intent.output)
  const named = formatsWithExtension(ext)
  const first = named[0]
  if (first === undefined) return intent
  if (intent.target === undefined) {
    return intent.kind === 'edit' ? { ...intent, named: first.id } : { ...intent, target: first.id }
  }
  if (FORMATS[intent.target].extensions.includes(ext.toLowerCase())) return intent
  const name = basename(intent.output)
  throw invalidArguments(
    `-o ${name} conflicts with --to ${intent.target}.`,
    `Name it ${basename(name, ext)}${primaryExtension(intent.target)}, or use --to ${first.id}.`,
  )
}

/**
 * Runs a conversion, compression or page operation and returns what happened
 * as data. It never prints and never throws a ForgeError: one that escapes is
 * reported as a command-level failure. The CLI renders the result (`renderRun`)
 * and the MCP server returns it (`src/mcp/tools.ts`).
 */
export async function runIntent(
  intent: RunnableIntent,
  opts: ExecuteOptions = {},
): Promise<RunReport> {
  // Video links among the inputs: fetched first, then run as the files they
  // became (video links spec §6).
  if (
    (intent.kind === 'convert' || intent.kind === 'compress' || intent.kind === 'edit') &&
    hasLinks(intent.inputs)
  ) {
    const { fetchLinkInputs } = await import('./link-inputs.js')
    let got: Awaited<ReturnType<typeof fetchLinkInputs>>
    try {
      got = await fetchLinkInputs(intent.inputs, {
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(intent.signIn ? { signIn: intent.signIn } : {}),
        ...(opts.onLinkDownload ? { onStatus: opts.onLinkDownload } : {}),
      })
    } catch (e) {
      if (!isForgeError(e)) throw e
      return nothingRan(intent.kind, [{ path: '', error: e }])
    }
    try {
      if (got.inputs.length === 0) return nothingRan(intent.kind, got.failures)
      const report = await runIntent(
        { ...intent, inputs: got.inputs, output: intent.output ?? opts.linkOutput ?? got.output },
        opts,
      )
      return { ...report, failures: [...got.failures, ...report.failures] }
    } finally {
      await got.dispose()
    }
  }
  try {
    if (intent.kind === 'pageop') return await runPageOp(intent, opts)
    if (intent.kind === 'extension-op') return await runExtensionOp(intent, opts)
    if (intent.kind === 'edit') return await runEdit(intent, opts)
    if (intent.kind === 'preset') {
      // Lazy: only a preset run needs the config layer and the preset runner.
      const { runPresetCommand } = await import('./preset-command.js')
      return await runPresetCommand(intent, opts.signal)
    }
    if (intent.kind === 'compress') return await runCompress(intent, opts)
    return await runConvert(intent, opts)
  } catch (e) {
    if (!isForgeError(e)) throw e
    return nothingRan(intent.kind, [{ path: '', error: e }])
  }
}

/** One report, rendered as text or as the §3.2 JSON document. */
export function renderRun(
  report: RunReport,
  opts: { json: boolean; debug: boolean },
): ExecuteResult {
  const exitCode = exitCodeFor(report.failures)
  if (opts.json) {
    return { exitCode, stdout: [JSON.stringify(runJson(VERSION, report))], stderr: [] }
  }
  const stdout =
    report.results.length === 0
      ? []
      : report.kind === 'pageop'
        ? reportPageOp(report)
        : report.results.length === 1
          ? reportSingle(report)
          : reportBatch(report)
  return { exitCode, stdout, stderr: reportFailures(report.failures, { debug: opts.debug }) }
}

function renderCommandFailure(
  error: ForgeError,
  opts: { json: boolean; debug: boolean },
): ExecuteResult {
  const failures = [{ path: '', error }]
  const exitCode = exitCodeFor(failures)
  if (opts.json) {
    return { exitCode, stdout: [JSON.stringify(errorJson(VERSION, error))], stderr: [] }
  }
  return { exitCode, stdout: [], stderr: reportFailures(failures, { debug: opts.debug }) }
}

async function runConfigCommand(intent: ConfigIntent, json: boolean): Promise<ExecuteResult> {
  // Lazy: a plain conversion has no reason to touch the config layer at all.
  const { runConfig } = await import('./config-command.js')
  const result = await runConfig(intent)
  if (json) {
    return {
      exitCode: 0,
      stdout: [JSON.stringify(configJson(VERSION, result.config, result.warnings))],
      stderr: [],
    }
  }
  return { exitCode: 0, stdout: result.stdout, stderr: [] }
}

/**
 * Turns an Intent into an ExecuteResult: the one place that does. It never
 * prints, and never throws a ForgeError — one that escapes (a refused config
 * value, say) is reported and given an exit code by the §3.4 rule.
 * src/index.ts writes what it returns.
 */
export async function execute(intent: Intent, opts: ExecuteOptions = {}): Promise<ExecuteResult> {
  const json = opts.json ?? false
  const debug = 'debug' in intent ? intent.debug : false
  try {
    if (intent.kind === 'config') return await runConfigCommand(intent, json)
    if (intent.kind === 'clip') {
      // Lazy, like config: nothing else needs the clipboard.
      const { runClipCommand } = await import('./clip-command.js')
      return await runClipCommand(intent, { ...opts, json, debug })
    }
    if (intent.kind === 'update') {
      const { runUpdate } = await import('./update-command.js')
      const result = await runUpdate(VERSION, {
        ...(opts.onInstalling ? { onInstalling: opts.onInstalling } : {}),
      })
      return {
        exitCode: 0,
        stdout: json
          ? [JSON.stringify({ forge: VERSION, ok: true, ...result.data })]
          : result.stdout,
        stderr: [],
      }
    }
    if (intent.kind === 'uninstall') {
      const { runUninstall } = await import('../menu/entry.js')
      const stdout: string[] = []
      const exitCode = await runUninstall(VERSION, (line) => stdout.push(line))
      return { exitCode, stdout, stderr: [] }
    }
    if (intent.kind === 'extensions') {
      const { runExtensions } = await import('./extensions-command.js')
      const result = await runExtensions(intent, { onDownload: opts.onDownload })
      return {
        exitCode: 0,
        stdout: json ? [JSON.stringify(extensionsJson(VERSION, result.data))] : result.stdout,
        stderr: [],
      }
    }
    if (intent.kind === 'formats') {
      return json
        ? {
            exitCode: 0,
            stdout: [JSON.stringify(formatsJson(VERSION, formatMatrix()))],
            stderr: [],
          }
        : { exitCode: 0, stdout: reportFormats(), stderr: [] }
    }
    if (intent.kind === 'probe') {
      const { probes, failures } = await probeFiles(intent.inputs)
      const exitCode = exitCodeFor(failures)
      if (json) {
        return {
          exitCode,
          stdout: [JSON.stringify(probeJson(VERSION, { probes, failures }))],
          stderr: [],
        }
      }
      return {
        exitCode,
        stdout: probes.flatMap((p, i) => [...(i > 0 ? [''] : []), ...reportProbe(p)]),
        stderr: reportFailures(failures, { debug }),
      }
    }
    if (intent.kind === 'palette' || intent.kind === 'scale' || intent.kind === 'card') {
      // Lazy: colour pulls in sharp only through samplePixels, and only here.
      const { runCard, runPalette, runScale } = await import('./colour.js')
      const o = { json, colour: opts.colour ?? false }
      if (intent.kind === 'card') return await runCard(intent, o)
      return intent.kind === 'palette' ? await runPalette(intent, o) : await runScale(intent, o)
    }
    if (intent.kind === 'transcribe') {
      const { runTranscribeCommand, transcribeFact } = await import('./transcribe-command.js')
      const stdout: string[] = []
      const stderr: string[] = []
      let notice: Notice | undefined
      const { onTranscribe } = opts
      let label = ''
      const exitCode = await runTranscribeCommand(intent, {
        out: (line) => stdout.push(line),
        err: (line) => stderr.push(line),
        ...(onTranscribe
          ? {
              onStart: (job: 'read' | 'transcribe') => {
                label = job === 'read' ? 'reading text' : 'transcribing'
                onTranscribe(label, '')
              },
              onProgress: (e: TranscribeEvent | ReadEvent) =>
                onTranscribe(label, transcribeFact(e)),
            }
          : {}),
        finished: (run) => {
          notice = finishNotice('Transcribe', run)
        },
      })
      return { exitCode, stdout, stderr, ...(notice ? { notice } : {}) }
    }
    if (intent.kind === 'shell') return { exitCode: 0, stdout: [], stderr: [] }
    // It runs until ctrl-c and prints as it goes; src/index.ts starts it itself.
    if (intent.kind === 'watch') {
      throw invalidArguments(
        'forge watch runs in a terminal until ctrl-c.',
        'Try: forge watch ./images --to webp',
      )
    }
    const report = await runIntent(withOutputFormat(intent), opts)
    const notice = finishNotice(noticeVerb(intent), finishedOf(report.results, report.failures))
    return { ...renderRun(report, { json, debug }), ...(notice ? { notice } : {}) }
  } catch (e) {
    if (!isForgeError(e)) throw e
    return renderCommandFailure(e, { json, debug })
  }
}
