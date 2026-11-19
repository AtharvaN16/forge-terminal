import { AsyncLocalStorage } from 'node:async_hooks'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants, existsSync, rmSync } from 'node:fs'
import {
  access,
  link,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import {
  classifyWriteError,
  outputExists,
  outputInvalid,
  outputPermissionDenied,
} from './errors.js'
import { fitName } from './output-path.js'

/**
 * Where a write goes before it is renamed onto `output`: beside it (a rename
 * across volumes is a copy), hidden, so a watched folder skips it, and ending
 * in `output`'s own extension, which Sharp reads the format from. The name is
 * cut to fit the folder: `output` itself may already be as long as a name can
 * be.
 */
export function tempBeside(output: string, tag = randomBytes(6).toString('hex')): string {
  const ext = extname(output)
  return join(dirname(output), fitName(`.forge-${tag}-${basename(output, ext)}`, ext))
}

/**
 * The temps a run in this process is writing right now: held by
 * `holdTemp` just before the write starts, let go by `releaseTemp` once
 * renamed or removed. Whatever ends Forge removes the ones still held
 * (`removeLiveTemps`), so a stopped run leaves no hidden file behind.
 */
const held = new Set<string>()

/** Marks `path` as a temp a run here is writing. Returns it. */
export function holdTemp(path: string): string {
  held.add(path)
  return path
}

/** The temp is renamed into place or removed: no longer this process's to clean. */
export function releaseTemp(path: string): void {
  held.delete(path)
}

/** The temps held now. */
export function liveTemps(): string[] {
  return [...held]
}

/** Removes every temp still held. Synchronous: safe in an `exit` handler. */
export function removeLiveTemps(): void {
  for (const path of held) {
    try {
      rmSync(path, { force: true })
    } catch {}
    held.delete(path)
  }
}

/**
 * Forge's own temp names, and nothing else: `tempBeside`'s
 * `.forge-<12 hex>-<name>` and media's two-pass logs `.forge-pass-<12 hex>…`.
 */
const OWN_TEMP = /^\.forge-(?:pass-)?[0-9a-f]{12}(?:-|$)/

/**
 * How old a temp must be before it counts as left behind by a crash. A live
 * encode touches its temp all the time (ffmpeg writes as it goes; an image
 * is written in one go at the end), so a day untouched is no live run's —
 * not this process's, not a second Forge's.
 */
export const STALE_TEMP_MS = 24 * 60 * 60 * 1000

/**
 * Removes the temps a crashed or killed run left in `dir`: files with
 * Forge's own temp name, untouched for a day, that no run here holds.
 * Best effort: a folder or file it cannot read is left as it is.
 */
export async function sweepStaleTemps(dir: string, now = Date.now()): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return
  }
  await Promise.all(
    names
      .filter((name) => OWN_TEMP.test(name))
      .map(async (name) => {
        const path = join(dir, name)
        if (held.has(path)) return
        try {
          const info = await lstat(path)
          if (!info.isFile() || now - info.mtimeMs < STALE_TEMP_MS) return
          await rm(path, { force: true })
        } catch {}
      }),
  )
}

/** Folders swept already by this process: once each is enough. */
const swept = new Map<string, Promise<void>>()

/**
 * Makes sure the folder `output` will be written into exists and is writable,
 * and says which it is when it is not.
 *
 * The writability check is what catches a read-only destination. `mkdir -p`
 * succeeds on a folder that already exists, and Sharp's own write error
 * carries no errno — only "system error: Permission denied" in its message —
 * so without this a locked folder surfaced as a generic "Conversion failed".
 * Inputs have always been checked the same way (`engines/image.ts`, spec
 * §11); this is the output side. Shared by both atomic writers below and in
 * `engines/image.ts`, so every engine reports it the same way.
 */
export async function prepareOutputDir(output: string): Promise<void> {
  const dir = dirname(output)
  try {
    await mkdir(dir, { recursive: true })
  } catch (cause) {
    const classified = classifyWriteError(output, cause)
    throw classified === cause ? outputInvalid(output, cause) : classified
  }
  try {
    await access(dir, constants.W_OK)
  } catch (cause) {
    throw outputPermissionDenied(output, cause)
  }
  // A folder Forge is about to write into: what an earlier crash left here goes.
  let sweep = swept.get(dir)
  if (!sweep) {
    sweep = sweepStaleTemps(dir)
    swept.set(dir, sweep)
  }
  await sweep
}

/** Windows holds a just-written file open for a moment (antivirus, the search indexer). */
const WINDOWS_RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES'])
const WINDOWS_RENAME_ATTEMPTS = 5
/**
 * For a caller moving something big that was only just written — a freshly
 * unpacked extension, tens of MB of DLLs Defender is still scanning: about
 * 4.5 s in all, the waits capped at 1 s.
 */
export const WINDOWS_RENAME_ATTEMPTS_LONG = 9

/**
 * `rename`, made safe to call on Windows. There a freshly written temp file is
 * often still held by a scanner or indexer, so the rename fails transiently
 * with EPERM/EBUSY/EACCES; it succeeds a few tens of milliseconds later. Retry
 * only those, with a short backoff (50, 100, 200, 400 ms), then give up with
 * the last error. Everywhere else it is exactly `rename` — a failure there is
 * real and retrying would only hide it.
 */
export async function renameAtomic(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  attempts: number = WINDOWS_RENAME_ATTEMPTS,
): Promise<void> {
  if (keeping.getStore() === true) {
    const linked = await placeExclusive(from, to)
    if (!linked) {
      // No hard links here: the plain rename below, right after a last check.
      if (existsSync(to)) throw outputExists(to)
      return keeping.exit(() => renameAtomic(from, to, platform, wait, attempts))
    }
    if (platform === 'darwin') await unhide(from, to)
    return
  }
  if (platform !== 'win32') {
    await rename(from, to)
    if (platform === 'darwin') await unhide(from, to)
    return
  }
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (attempt >= attempts || !code || !WINDOWS_RETRYABLE.has(code)) throw e
      await wait(Math.min(50 * 2 ** (attempt - 1), 1000))
    }
  }
}

/**
 * Set while a run without `--force` writes (`runPlan`). Write-safety looked
 * for an existing output before the run began, but a second forge aimed at the
 * same name can finish in between, and a plain rename would replace its file
 * without a word (08-breaker #2). Inside this, the last step refuses instead.
 */
const keeping = new AsyncLocalStorage<boolean>()

/** Runs `fn` with every `renameAtomic` inside it refusing to replace a file. */
export function withoutReplacing<T>(fn: () => Promise<T>): Promise<T> {
  return keeping.run(true, fn)
}

/**
 * `from` onto `to` only if `to` is not there. A hard link fails with EEXIST
 * when the name is taken and is still all-or-nothing, so there is never a
 * partial file at `to` (invariant 6). A volume that has no hard links
 * (FAT, exFAT, some network shares) gets a check right before a rename: a
 * window of a moment rather than the whole encode.
 */
async function placeExclusive(from: string, to: string): Promise<boolean> {
  try {
    await link(from, to)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw outputExists(to)
    if (code !== undefined && NO_LINKS.has(code)) return false
    throw e
  }
  await unlink(from).catch(() => {})
  return true
}

const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK'])

/**
 * iCloud Drive (Desktop & Documents) marks a file whose name starts with a dot
 * hidden a few seconds after it appears, and a rename keeps the mark: a long
 * encode beside an output on the desktop came out faded in Finder and missing
 * from the desktop. So a dot-named temp renamed to a visible name has the mark
 * taken off. Best effort: a file it cannot touch is still written.
 */
function unhide(from: string, to: string): Promise<void> {
  if (!basename(from).startsWith('.') || basename(to).startsWith('.')) return Promise.resolve()
  return new Promise((resolve) => {
    execFile('/usr/bin/chflags', ['nohidden', to], () => resolve())
  })
}

/**
 * Invariant 6: temp file, then rename. Never a partial file at the real path.
 *
 * Shared by every engine that writes bytes it already holds in memory (as
 * opposed to `image.ts`'s Sharp-pipeline variant, which streams an encode
 * straight to the temp file and is a genuinely different function — see that
 * file's own `writeAtomic`).
 *
 * Cleanup must never mask the original error: if the write or rename fails
 * and the best-effort `rm` of the temp file then *also* fails (EACCES, EBUSY,
 * ...), the caller must still see the real cause, not the cleanup failure.
 */
export async function writeAtomic(path: string, bytes: Uint8Array): Promise<number> {
  await prepareOutputDir(path)

  const temp = holdTemp(tempBeside(path))
  try {
    await writeFile(temp, bytes)
    await renameAtomic(temp, path)
    return bytes.byteLength
  } catch (e) {
    // `force` only swallows ENOENT. A cleanup failure (EACCES, EBUSY, ...)
    // must never replace the real error that is about to be thrown.
    await rm(temp, { force: true }).catch(() => {})
    throw classifyWriteError(path, e)
  } finally {
    releaseTemp(temp)
  }
}
