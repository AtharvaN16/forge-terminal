import { abandonWork, workInFlight } from '../core/in-flight.js'

export type StopSignal = 'SIGINT' | 'SIGTERM' | 'SIGHUP'

const STOP_SIGNALS: StopSignal[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

/** The exit status a shell reports for a death by `signal`: 128 + its number. */
export const SIGNAL_EXIT: Record<StopSignal, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }

/**
 * Ends Forge at once, as `signal` would have without a handler. Not
 * `process.exit`: that joins libuv's thread pool first, and an image encode
 * busy there (libvips, aom) cannot be interrupted — exit waited the whole
 * encode out, five minutes for a 96 MP AVIF, measured with `sample`
 * (QA 2026-11, screens #1). Death by the signal does not wait. Its listeners
 * go first, so the signal's default action applies. Windows cannot always
 * re-raise a signal; there it exits with the status the signal would give.
 */
export function dieBy(signal: StopSignal, platform: NodeJS.Platform = process.platform): void {
  process.removeAllListeners(signal)
  if (platform !== 'win32') {
    try {
      process.kill(process.pid, signal)
      return
    } catch {}
  }
  process.exit(SIGNAL_EXIT[signal])
}

export interface StopOptions {
  /**
   * How long the run's own stop gets before Forge abandons the work and
   * exits: a child is killed and its temps go at once, but an image encode
   * in progress cannot be stopped and would otherwise run on for minutes.
   * Undefined: no limit, only a second signal ends it (`forge watch`, which
   * finishes the file it is on by design).
   */
  graceMs?: number | undefined
  /** Which signals get the run's own stop; the others end Forge at once. Default: all three. */
  graceful?: StopSignal[]
  /** Seams for tests. */
  die?: (signal: StopSignal) => void
  on?: (signal: StopSignal, listener: () => void) => void
  off?: (signal: StopSignal, listener: () => void) => void
}

/**
 * ctrl-c, SIGTERM and SIGHUP for a run that has children and temps: until
 * the returned function is called, the first one calls `stop` (the run's
 * own abort: ffmpeg killed, its temps removed, nothing written), and if
 * Forge is still here `graceMs` later, or a second signal comes, the work
 * left is abandoned and Forge exits with the signal's status.
 *
 * Before this the CLI kept Node's default for everything but extension
 * jobs: Forge died on the spot and its ffmpeg encoded on, orphaned, into a
 * hidden temp file (QA 2026-11, breaker #1).
 */
export function stopOnSignals(
  stop: (signal: StopSignal) => void,
  opts: StopOptions = {},
): () => void {
  const die = opts.die ?? ((signal: StopSignal) => dieBy(signal))
  const on = opts.on ?? ((s, l) => process.on(s, l))
  const off = opts.off ?? ((s, l) => process.removeListener(s, l))
  const graceful = new Set(opts.graceful ?? STOP_SIGNALS)
  let stopping = false
  let timer: NodeJS.Timeout | undefined
  const end = (signal: StopSignal) => {
    abandonWork()
    die(signal)
  }
  const listeners = STOP_SIGNALS.map((signal) => {
    const listener = () => {
      if (stopping || !graceful.has(signal)) return end(signal)
      stopping = true
      stop(signal)
      if (opts.graceMs !== undefined) {
        timer = setTimeout(() => end(signal), opts.graceMs)
        // A run that stops in time exits on its own; this never holds it.
        timer.unref()
      }
    }
    on(signal, listener)
    return [signal, listener] as const
  })
  return () => {
    if (timer) clearTimeout(timer)
    for (const [signal, listener] of listeners) off(signal, listener)
  }
}

export interface LeftoverDeps {
  inFlight: () => boolean
  abandon: () => void
  die: (signal: StopSignal) => void
  graceMs: number
  pollMs: number
}

const LEFTOVER_DEFAULTS: LeftoverDeps = {
  inFlight: workInFlight,
  abandon: abandonWork,
  die: (signal) => dieBy(signal),
  graceMs: 1000,
  pollMs: 25,
}

/**
 * Once Forge is done — the shell closed (ctrl-c, quit), an MCP client hung
 * up — the run it was on has been told to stop, as esc does (App's unmount,
 * the SDK's abort of each call). ffmpeg is killed at once, but an
 * image encode cannot be stopped part way, and it used to hold Forge open,
 * the screen frozen, until it had finished and written its file — five
 * minutes for a 96 MP AVIF (QA 2026-11, screens #1). So: whatever is still
 * under way after a moment is abandoned (children killed, temps removed)
 * and Forge ends as ctrl-c ends a program: by SIGINT (`dieBy`). Nothing
 * under way: this returns and Forge ends as usual.
 */
export async function endLeftoverWork(deps: Partial<LeftoverDeps> = {}): Promise<void> {
  const d = { ...LEFTOVER_DEFAULTS, ...deps }
  const until = Date.now() + d.graceMs
  while (d.inFlight() && Date.now() < until) {
    await new Promise((r) => setTimeout(r, d.pollMs))
  }
  if (!d.inFlight()) return
  d.abandon()
  d.die('SIGINT')
}
