import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { heicDecoderUnavailable } from '../core/errors.js'
import type { FormatId } from '../core/types.js'
import { decodeHeic, heicDecodable } from './heic.js'
import { loadSharp } from './libs.js'
import { decodeRaw } from './raw.js'

const run = promisify(execFile)

/**
 * What Sharp opens for an image at `path`: the file itself, or — for the two
 * formats Sharp cannot decode, HEIC and camera RAW — the bytes of the PNG the
 * system decoded it to (engines/heic.ts, engines/raw.ts). Bytes rather than
 * the temporary file, so nothing is left on disk to clean up: the PNG is read
 * and deleted as soon as it is written. Encoding from those bytes runs the
 * same libvips decode as encoding from the file, so the output is the same.
 *
 * Either way the caller rotates first (invariant 4). `sips` keeps a photo's
 * orientation as EXIF in the PNG rather than turning its pixels — measured
 * for both formats — so skipping `.rotate()` because "sips already did it"
 * leaves a portrait photo on its side.
 */
export async function decodedInput(path: string, format: FormatId): Promise<string | Buffer> {
  if (format === 'heic' || format === 'raw') return cachedDecode(path, format)
  if (await appleMatchesCmyk(path, format)) {
    // ColorSync failed (a profile it refused): libvips's own match, as before.
    return cachedDecode(path, 'cmyk').catch(() => path)
  }
  return path
}

const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc'

/**
 * A CMYK photo on a Mac is matched to sRGB by ColorSync (`sips`), not
 * libvips. libvips matches without black point compensation, which ColorSync
 * (Preview) and Photoshop both use: a print profile's shadows came out up to
 * 27 levels darker than Preview shows them (ΔE about 4 to 5 over the whole
 * picture, measured on a "Chemical proof" CMYK). Sharp has no setting for it.
 * One page only: sips reads the first of a multi-page TIFF. Elsewhere,
 * libvips as before.
 */
async function appleMatchesCmyk(path: string, format: FormatId): Promise<boolean> {
  if (process.platform !== 'darwin' || (format !== 'jpeg' && format !== 'tiff')) return false
  if (!existsSync(SRGB)) return false
  const { size, mtimeMs } = await stat(path).catch(() => ({ size: -1, mtimeMs: -1 }))
  const known = spaces.get(path)
  if (known && known.size === size && known.mtimeMs === mtimeMs) return known.cmyk
  const sharp = await loadSharp()
  const meta = await sharp(path)
    .metadata()
    .catch(() => undefined)
  const cmyk = meta?.space === 'cmyk' && (meta.pages ?? 1) === 1
  spaces.set(path, { size, mtimeMs, cmyk })
  if (spaces.size > 64) spaces.delete(spaces.keys().next().value as string)
  return cmyk
}

/** Whether a JPEG or TIFF is a one-page CMYK, by path, as it was when read. */
const spaces = new Map<string, { size: number; mtimeMs: number; cmyk: boolean }>()

/** A CMYK picture matched to sRGB by ColorSync, as a PNG; EXIF orientation is kept as EXIF. */
async function matchCmyk(path: string): Promise<Buffer> {
  const out = join(tmpdir(), `forge-cmyk-${randomBytes(8).toString('hex')}.png`)
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'png', '--matchTo', SRGB, path, '--out', out], {
      timeout: 120_000,
    })
    return await readFile(out)
  } finally {
    await rm(out, { force: true }).catch(() => {})
  }
}

/**
 * How much decoded PNG is kept. One photo is looked at by several steps in a
 * row — Trim's measure, the crop preview, the size search, the run, the
 * close-up on Done — and each used to run sips (seconds for a RAW) again.
 * Four entries, one per batch worker at the default pool size, so a batch
 * that measures then runs each file still finds its own. 256 MB, because
 * the PNG is big: a 12 MP HEIC decodes to about 20–35 MB, a 48 MP RAW to
 * well over 100 MB, and this is memory held between steps for nothing else.
 * A decode bigger than the whole limit is not kept at all.
 */
const ENTRIES = 4
const BYTES = 256 * 1024 * 1024
let limitBytes = BYTES

/**
 * How long the cache keeps what it holds once nothing asks. A photo's steps
 * come seconds apart, but the shell stays open for hours: without this, the
 * last batch's PNGs would be held until Forge quit.
 */
const IDLE_MS = 60_000
let idleMs = IDLE_MS
let idle: ReturnType<typeof setTimeout> | undefined

/** Starts the idle clock again; it never keeps the process alive by itself. */
function touched(): void {
  clearTimeout(idle)
  idle = setTimeout(() => cache.clear(), idleMs)
  idle.unref?.()
}

interface Entry {
  /** The file as it was when decoded: a changed file is decoded afresh. */
  size: number
  mtimeMs: number
  png: Promise<Buffer>
  /** The PNG's length once decoded; 0 while it is still decoding. */
  bytes: number
}

/** Least recently used first: a Map keeps insertion order, and a hit moves to the end. */
const cache = new Map<string, Entry>()

/**
 * The decoded PNG, from the cache when the file's size and modified time
 * still match what was decoded. The promise is kept, not the bytes, so two
 * steps asking at once share one decode. A failure is not kept: a decoder
 * that was missing can be installed, and the next ask should try again.
 */
async function cachedDecode(path: string, format: 'heic' | 'raw' | 'cmyk'): Promise<Buffer> {
  const { size, mtimeMs } = await stat(path)
  touched()
  const key = `${format}\0${path}`
  const hit = cache.get(key)
  cache.delete(key)
  if (hit && hit.size === size && hit.mtimeMs === mtimeMs) {
    cache.set(key, hit)
    return hit.png
  }
  const entry: Entry = { size, mtimeMs, png: decode(path, format), bytes: 0 }
  cache.set(key, entry)
  entry.png.then(
    (png) => {
      entry.bytes = png.length
      if (png.length > limitBytes && cache.get(key) === entry) cache.delete(key)
      evict()
    },
    () => {
      if (cache.get(key) === entry) cache.delete(key)
    },
  )
  return entry.png
}

function evict(): void {
  let total = 0
  for (const e of cache.values()) total += e.bytes
  for (const [key, e] of cache) {
    if (cache.size <= ENTRIES && total <= limitBytes) break
    cache.delete(key)
    total -= e.bytes
  }
}

async function decode(path: string, format: 'heic' | 'raw' | 'cmyk'): Promise<Buffer> {
  if (format === 'cmyk') return matchCmyk(path)
  if (format === 'heic' && !(await heicDecodable())) throw heicDecoderUnavailable(path)
  const decoded = format === 'heic' ? await decodeHeic(path) : await decodeRaw(path)
  try {
    return await readFile(decoded.path)
  } finally {
    await decoded.cleanup()
  }
}

/** Only for tests: forgets every decode. */
export function clearDecodedCacheForTests(): void {
  cache.clear()
  spaces.clear()
  clearTimeout(idle)
}

/** Only for tests: a shorter idle time, so letting go is tested without a minute's wait. Undefined restores it. */
export function idleDecodedCacheForTests(ms: number | undefined): void {
  idleMs = ms ?? IDLE_MS
}

/** Only for tests: a smaller byte limit, so eviction is tested without 256 MB of PNG. Undefined restores it. */
export function limitDecodedCacheForTests(bytes: number | undefined): void {
  limitBytes = bytes ?? BYTES
}
