import { type ChildProcess, spawn } from 'node:child_process'

/**
 * The worker processes Forge has running right now — ffmpeg, an extension's
 * runner, yt-dlp, a transcribe helper — so that whatever ends Forge ends them
 * too. Without this a CLI run stopped by ctrl-c, SIGTERM or SIGHUP left
 * ffmpeg encoding on at full CPU, reparented to launchd, into a temp file
 * nothing would ever rename (QA 2026-11, breaker #1).
 *
 * Two ways out are covered:
 * - Forge exits on its own terms (a signal it handles, ctrl-c in the app,
 *   `process.exit`): `killLiveChildren` kills each one synchronously.
 * - Forge is killed outright (kill -9, a crash in native code): nothing in
 *   this process runs any more. macOS has no "die with my parent" setting,
 *   so each child gets a lifeline — a tiny `sh` that blocks reading a pipe
 *   from Forge. The kernel closes that pipe whatever way Forge dies; the
 *   read returns and the shell kills the child. It is killed itself as soon
 *   as the child exits, so it never outlives it to hit a reused pid.
 *
 * Windows has no `sh`; a child there is ended by `killLiveChildren` only.
 */
/** Each child, with its lifeline where it has one, and whether it is work under way. */
const live = new Map<ChildProcess, { lifeline: ChildProcess | undefined; pooled: boolean }>()

export interface GuardOptions {
  /**
   * A runner kept between jobs (an extension's `--serve`): killed with
   * Forge, but not work under way while it waits, and no lifeline — it ends
   * by itself when the stdin Forge holds closes.
   */
  pooled?: boolean
}

/** Says a child should die with Forge. Returns it, for chaining at the spawn. */
export function guardChild<T extends ChildProcess>(child: T, opts: GuardOptions = {}): T {
  if (child.pid === undefined) return child
  const pooled = opts.pooled === true
  const lifeline = process.platform === 'win32' || pooled ? undefined : lifelineFor(child.pid)
  live.set(child, { lifeline, pooled })
  const forget = () => {
    live.delete(child)
    lifeline?.kill('SIGKILL')
  }
  child.once('exit', forget)
  child.once('close', forget)
  child.once('error', forget)
  return child
}

function lifelineFor(pid: number): ChildProcess | undefined {
  try {
    // `read` returns when Forge's end of stdin closes: Forge is gone.
    const sh = spawn(
      '/bin/sh',
      ['-c', 'read _; kill -9 "$1" 2>/dev/null', 'forge-lifeline', `${pid}`],
      {
        stdio: ['pipe', 'ignore', 'ignore'],
        // Its own process group: the terminal's ctrl-c must not end it first.
        detached: true,
      },
    )
    sh.on('error', () => {})
    sh.stdin?.on('error', () => {})
    // Neither the lifeline nor its pipe keeps Forge running.
    sh.unref()
    ;(sh.stdin as unknown as { unref?: () => void } | null)?.unref?.()
    return sh
  } catch {
    return undefined
  }
}

/** Kills every child still running. Synchronous: safe in an `exit` handler. */
export function killLiveChildren(): void {
  for (const [child, { lifeline }] of live) {
    try {
      child.kill('SIGKILL')
      lifeline?.kill('SIGKILL')
    } catch {}
  }
}

/** How many children are running work that has not finished (pooled runners waiting are not). */
export function liveChildCount(): number {
  let n = 0
  for (const { pooled } of live.values()) if (!pooled) n++
  return n
}
