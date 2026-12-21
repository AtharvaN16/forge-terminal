import { type FSWatcher, watch } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isIgnoredName } from './folder.js'

export interface WatchFolderOptions {
  /** How long a file must stay the same size and age before it is read: 1 s. */
  settleMs?: number
  /** How often the folder is looked at again, whatever the OS reports: 500 ms. */
  pollMs?: number
  /** A path never to hand over: the files Forge itself is writing. */
  ignore?: (path: string) => boolean
  /** How often files already handed over are looked at for a change: 5 s. */
  sweepMs?: number
  /**
   * A new file, finished: it has not changed for `settleMs`. `changed`: one
   * handed over before (or there from the start) that was written again in
   * place, such as a file saved over.
   */
  onFile: (path: string, changed: boolean) => void
}

interface Stamp {
  size: number
  mtimeMs: number
}

export interface FolderWatch {
  /**
   * Watch a file handed over again: once it changes (a copy that paused,
   * then went on), it settles and is handed over anew.
   */
  again(path: string): void
  close(): void
}

/**
 * Watches one folder (one level, as a folder drop reads it) for files that
 * arrive, and hands each over once it has stopped changing — a screenshot
 * being written, a copy or a download is never read half-done (spec: watch,
 * "How it behaves"). Hidden files, temp files and unfinished downloads are
 * never handed over; nor is anything `ignore` claims.
 *
 * The folder is looked at every `pollMs` as well as whenever the OS says it
 * changed: `fs.watch` can miss events (and does across sleep), and a look is
 * cheap — one readdir, and a stat per file not yet settled. A file that goes
 * away and comes back is new again. A file handed over (or there from the
 * start) and then written again in place is handed over again, `changed`:
 * it is looked at when the OS names it, and every `sweepMs` in case the OS
 * did not. Data only: what to do with a file is the caller's business.
 */
export function watchFolder(
  dir: string,
  known: Iterable<string>,
  opts: WatchFolderOptions,
): FolderWatch {
  const abs = resolve(dir)
  const settleMs = opts.settleMs ?? 1000
  const pollMs = opts.pollMs ?? 500
  const sweepMs = opts.sweepMs ?? 5000
  // Files handed over (or there from the start), each as it was then (not
  // yet looked at: one there from the start), and files still settling.
  const done = new Map<string, Stamp | undefined>([...known].map((p) => [resolve(p), undefined]))
  const pending = new Map<
    string,
    { size: number; mtimeMs: number; since: number; changed: boolean }
  >()
  // Named by the OS since the last look; every file, at a sweep.
  const touched = new Set<string>()
  let swept = 0
  // Handed over, then given back (`again`): as it was then, until it changes.
  const back = new Map<string, { size: number; mtimeMs: number }>()
  let closed = false
  let looking = false
  let again = false

  const look = async (): Promise<void> => {
    if (closed) return
    if (looking) {
      again = true
      return
    }
    looking = true
    try {
      const entries = await readdir(abs, { withFileTypes: true }).catch(() => [])
      const present = new Set<string>()
      const sweep = Date.now() - swept >= sweepMs
      if (sweep) swept = Date.now()
      const named = new Set(touched)
      touched.clear()
      for (const entry of entries) {
        if (!entry.isFile() || isIgnoredName(entry.name)) continue
        const path = join(abs, entry.name)
        present.add(path)
        if (opts.ignore?.(path)) continue
        if (done.has(path)) {
          const was = done.get(path)
          if (was !== undefined && !sweep && !named.has(path)) continue
          const s = await stat(path).catch(() => undefined)
          if (!s || closed) continue
          if (was === undefined) done.set(path, { size: s.size, mtimeMs: s.mtimeMs })
          else if (was.size !== s.size || was.mtimeMs !== s.mtimeMs) {
            // Written again in place: it settles, then goes over again.
            done.delete(path)
            pending.set(path, {
              size: s.size,
              mtimeMs: s.mtimeMs,
              since: Date.now(),
              changed: true,
            })
          }
          continue
        }
        const s = await stat(path).catch(() => undefined)
        if (!s || closed) continue
        const now = Date.now()
        const left = back.get(path)
        if (left) {
          if (left.size === s.size && left.mtimeMs === s.mtimeMs) continue
          back.delete(path)
        }
        const was = pending.get(path)
        if (!was || was.size !== s.size || was.mtimeMs !== s.mtimeMs) {
          const changed = was?.changed ?? false
          pending.set(path, { size: s.size, mtimeMs: s.mtimeMs, since: now, changed })
          continue
        }
        if (now - was.since < settleMs) continue
        pending.delete(path)
        done.set(path, { size: s.size, mtimeMs: s.mtimeMs })
        opts.onFile(path, was.changed)
      }
      // Gone: forget it, so the same name arriving later is new again.
      for (const path of [...done.keys(), ...pending.keys(), ...back.keys()]) {
        if (!present.has(path)) {
          done.delete(path)
          pending.delete(path)
          back.delete(path)
        }
      }
    } finally {
      looking = false
      if (again && !closed) {
        again = false
        void look()
      }
    }
  }

  const timer = setInterval(() => void look(), pollMs)
  let watcher: FSWatcher | undefined
  try {
    watcher = watch(abs, { persistent: false }, (_event, name) => {
      if (name) touched.add(join(abs, String(name)))
      void look()
    })
    watcher.on('error', () => {})
  } catch {
    // Polling alone still finds every file, only a little later.
  }
  void look()

  return {
    again(path) {
      const abs = resolve(path)
      if (closed || !done.has(abs)) return
      void stat(abs)
        .then((s) => {
          if (closed || !done.has(abs)) return
          done.delete(abs)
          back.set(abs, { size: s.size, mtimeMs: s.mtimeMs })
        })
        .catch(() => {})
    },
    close() {
      closed = true
      clearInterval(timer)
      watcher?.close()
    },
  }
}
