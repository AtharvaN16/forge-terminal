import { execFile, spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { guardChild } from '../core/children.js'
import type { MediaFacts } from '../core/types.js'
import { readProbe } from './media-probe.js'

const execFileAsync = promisify(execFile)

export interface Ffmpeg {
  ffmpeg: string
  ffprobe: string
  /** The encoders and filters it was built with; absent when they could not be read. */
  has?: ReadonlySet<string>
}

/**
 * The folders to look in for ffmpeg, in order (video spec §3.7): PATH first,
 * so a user's own choice wins, then Homebrew's two prefixes on a Mac, which a
 * shell launched from Finder may leave off PATH.
 */
export function ffmpegCandidates(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): string[] {
  const path = env.PATH ?? env.Path ?? ''
  const sep = platform === 'win32' ? ';' : ':'
  const dirs = path.split(sep).filter(Boolean)
  if (platform === 'darwin') dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  return [...new Set(dirs)]
}

const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)

async function runnable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Every name in `ffmpeg -encoders` or `-filters` output: the second word of each row. */
export function readNames(text: string): Set<string> {
  const names = new Set<string>()
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*[A-Z.|]{3,6}\s+(\S+)\s/)
    if (m?.[1] && m[1] !== '=') names.add(m[1])
  }
  return names
}

/** The folder of Forge's own ffmpeg (the video extension), when it is installed. */
async function extensionDir(): Promise<string | undefined> {
  try {
    const { installed } = await import('../extensions/paths.js')
    return (await installed('video'))?.dir
  } catch {
    return undefined
  }
}

/** The folder of the ffmpeg the user pointed Forge to in /extensions, if any. */
async function chosenDir(): Promise<string | undefined> {
  try {
    const { chosenPath } = await import('../extensions/own.js')
    const path = await chosenPath('video')
    return path === undefined ? undefined : dirname(path)
  } catch {
    return undefined
  }
}

/** Forge's own ffmpeg goes once the user's is used: one copy, always (own.ts). */
async function dropForgeCopy(): Promise<void> {
  try {
    const { removeForgeCopy } = await import('../extensions/own.js')
    await removeForgeCopy('video')
  } catch {}
}

async function resolveFfmpeg(): Promise<Ffmpeg | undefined> {
  // The ffmpeg the user chose, then their own (PATH, Homebrew), then Forge's download.
  const ext = await extensionDir()
  const chosen = await chosenDir()
  const dirs = [
    ...(chosen ? [chosen] : []),
    ...ffmpegCandidates(process.platform, process.env),
    ...(ext ? [ext] : []),
  ]
  for (const dir of dirs) {
    const ffmpeg = join(dir, exe('ffmpeg'))
    const ffprobe = join(dir, exe('ffprobe'))
    if (!(await runnable(ffmpeg)) || !(await runnable(ffprobe))) continue
    try {
      await execFileAsync(ffmpeg, ['-hide_banner', '-version'], { timeout: 5000 })
    } catch {
      // Present but broken (a half-removed install): look further.
      continue
    }
    const [encoders, filters] = await Promise.all(
      ['-encoders', '-filters'].map((flag) =>
        execFileAsync(ffmpeg, ['-hide_banner', flag], { timeout: 5000, maxBuffer: 4 << 20 })
          .then(({ stdout }) => readNames(stdout))
          .catch(() => undefined),
      ),
    )
    const has = encoders && filters ? new Set([...encoders, ...filters]) : undefined
    if (ext !== undefined && dir !== ext) await dropForgeCopy()
    return { ffmpeg, ffprobe, ...(has ? { has } : {}) }
  }
  return undefined
}

let found: Promise<Ffmpeg | undefined> | undefined
let forced: { value: Ffmpeg | undefined } | null = null
/** What the last look found, for a question asked without waiting (`knownFfmpeg`). */
let last: Ffmpeg | undefined

/** Where ffmpeg and ffprobe are, or undefined when this machine has neither. */
export function findFfmpeg(): Promise<Ffmpeg | undefined> {
  if (forced) return Promise.resolve(forced.value)
  // Found is kept for the process; not found is looked for again next time,
  // so ffmpeg installed while Forge is open is picked up without a restart.
  const look = found ?? resolveFfmpeg()
  found = look.then((t) => {
    if (!t) found = undefined
    last = t
    return t
  })
  return found
}

/**
 * The ffmpeg found already, without looking: undefined until `findFfmpeg`
 * has settled once. Probing a video or sound file finds it, so whatever
 * asks about a probed file has its answer.
 */
export function knownFfmpeg(): Ffmpeg | undefined {
  return forced ? forced.value : last
}

/** Only for tests: pretend ffmpeg is at `value` (undefined: absent); `null` restores real detection. */
export function forceFfmpegForTests(value: Ffmpeg | undefined | null): void {
  forced = value === null ? null : { value }
  found = undefined
  last = undefined
}

/** The facts of a video or sound file, read by ffprobe. Throws when ffprobe cannot read it. */
export async function probeMedia(path: string, tools?: Ffmpeg): Promise<MediaFacts> {
  const t = tools ?? (await findFfmpeg())
  if (!t) throw new Error('ffmpeg is not installed')
  const { stdout } = await execFileAsync(
    t.ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
    { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  )
  return readProbe(JSON.parse(stdout))
}

/**
 * The time of the keyframe at or before `at`, where a copied cut can start.
 * Read from the packets' key flags, which every container keeps: decoders
 * may ignore `-skip_frame nokey` (VP9's does, and every frame looks like a
 * keyframe). Reads the 15 s before it, then from the start when none is
 * there. Undefined when ffprobe cannot say.
 */
export async function keyframeAtOrBefore(
  path: string,
  at: number,
  tools?: Ffmpeg,
): Promise<number | undefined> {
  const t = tools ?? (await findFfmpeg())
  if (!t) return undefined
  const keys = async (from: number) => {
    const { stdout } = await execFileAsync(
      t.ffprobe,
      [
        ...['-v', 'error', '-select_streams', 'v:0', '-show_packets'],
        ...['-show_entries', 'packet=pts_time,dts_time,flags', '-of', 'csv=p=0'],
        ...['-read_intervals', `${from}%${at + 0.01}`, path],
      ],
      { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
    )
    return readKeyframes(stdout).filter((n) => n <= at + 0.001)
  }
  try {
    const from = Math.max(0, at - 15)
    let times = await keys(from)
    if (!times.length && from > 0) times = await keys(0)
    return times.length ? Math.max(...times) : undefined
  } catch {
    return undefined
  }
}

/** The keyframes' times in `ffprobe -show_packets` csv rows of pts_time,dts_time,flags. */
export function readKeyframes(csv: string): number[] {
  const out: number[] = []
  for (const line of csv.split('\n')) {
    const [pts, dts, flags] = line.split(',')
    if (!flags?.includes('K')) continue
    const time = Number.parseFloat(pts ?? '')
    const t = Number.isFinite(time) ? time : Number.parseFloat(dts ?? '')
    if (Number.isFinite(t)) out.push(t)
  }
  return out
}

/** Samples a second the levels are read at: enough for a peak per column, little to decode. */
const LEVEL_RATE = 4000

/**
 * The sound's loudness across the file, one level (0–1, the loudest 1) per
 * column, for Trim's peaks. Null when there is no sound. Decodes the sound
 * alone, mono and slow, streamed: an hour is a few seconds' work.
 */
export async function soundLevels(
  path: string,
  duration: number,
  columns: number,
  opts: { signal?: AbortSignal; tools?: Ffmpeg } = {},
): Promise<number[] | null> {
  const t = opts.tools ?? (await findFfmpeg())
  if (!t) return null
  const total = Math.max(1, Math.round(duration * LEVEL_RATE))
  const per = Math.max(1, Math.ceil(total / columns))
  const peaks = new Array<number>(columns).fill(0)
  let n = 0
  let carry: Buffer = Buffer.alloc(0)
  const ok = await new Promise<boolean>((resolve, reject) => {
    const child = guardChild(
      spawn(
        t.ffmpeg,
        [
          ...['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', path],
          ...['-map', '0:a:0', '-ac', '1', '-ar', String(LEVEL_RATE), '-f', 's16le', '-'],
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    )
    const onAbort = () => child.kill('SIGKILL')
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (chunk: Buffer) => {
      const b = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const whole = b.length - (b.length % 2)
      for (let i = 0; i < whole; i += 2) {
        const v = Math.abs(b.readInt16LE(i))
        const col = Math.min(columns - 1, Math.floor(n / per))
        if (v > (peaks[col] ?? 0)) peaks[col] = v
        n++
      }
      carry = b.subarray(whole)
    })
    child.stderr.resume()
    child.on('error', reject)
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) reject(opts.signal.reason ?? new Error('aborted'))
      // No sound stream to map: ffmpeg refuses, which is the answer.
      else resolve(code === 0 && n > 0)
    })
  })
  if (!ok) return null
  const loudest = Math.max(1, ...peaks)
  // A square root, as the ear hears: quiet speech still shows.
  return peaks.map((v) => Math.sqrt(v / loudest))
}

/** One frame at `seconds`, upright, written to `out` as a PNG: Crop to shape's preview. */
export async function frameAt(
  path: string,
  seconds: number,
  out: string,
  tools?: Ffmpeg,
): Promise<void> {
  await runFfmpeg(['-ss', String(Math.max(0, seconds)), '-i', path, '-frames:v', '1', '-y', out], {
    tools,
  })
}

/** The seconds encoded, from the last `out_time_us=` in a chunk of ffmpeg's `-progress` lines. */
export function readProgress(chunk: string): number | undefined {
  let last: number | undefined
  for (const m of chunk.matchAll(/out_time_us=(\d+)/g)) last = Number(m[1]) / 1e6
  return last
}

export interface RunOptions {
  signal?: AbortSignal | undefined
  /** Seconds of the output encoded so far, as ffmpeg reports them. */
  onTime?: ((seconds: number) => void) | undefined
  tools?: Ffmpeg | undefined
  /** ffmpeg's own report wanted (loudnorm's measurement): log at info, and resolve with it. */
  report?: boolean
}

/** ffmpeg's stderr kept for an error: the last lines say why it failed. */
const STDERR_KEEP = 4000

/**
 * Runs ffmpeg once with `args` (input and output included). Streams: nothing
 * is held in memory but its last words, which it resolves with. Rejects with the signal's reason when
 * aborted (the child is killed), or with an Error carrying the tail of
 * ffmpeg's stderr when it fails. No timeout: a long video takes long.
 */
export async function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<string> {
  const { signal, onTime } = opts
  if (signal?.aborted) throw signal.reason ?? new Error('aborted')
  const t = opts.tools ?? (await findFfmpeg())
  if (!t) throw new Error('ffmpeg is not installed')
  const level = opts.report ? 'info' : 'error'
  const full = [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    level,
    '-progress',
    'pipe:1',
    '-nostats',
    ...args,
  ]
  return new Promise<string>((resolve, reject) => {
    const child = guardChild(spawn(t.ffmpeg, full, { stdio: ['ignore', 'pipe', 'pipe'] }))
    let stderr = ''
    const onAbort = () => child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    // Whole lines only: a report split across two chunks would read as a smaller number.
    let partial = ''
    child.stdout.on('data', (chunk: string) => {
      const text = partial + chunk
      const end = text.lastIndexOf('\n')
      partial = text.slice(end + 1)
      const s = readProgress(text.slice(0, end + 1))
      if (s !== undefined) onTime?.(s)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_KEEP)
    })
    child.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort)
      reject(e)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(signal.reason ?? new Error('aborted'))
      else if (code === 0) resolve(stderr)
      else reject(new Error(stderr.trim() || `ffmpeg exited with ${code}`))
    })
  })
}
