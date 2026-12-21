import { constants } from 'node:fs'
import { access, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Metadata, Sharp } from 'sharp'
import {
  holdTemp,
  prepareOutputDir,
  releaseTemp,
  renameAtomic,
  tempBeside,
} from '../core/atomic.js'
import { parseHex } from '../core/colour/space.js'
import { type Aspect, aspectLabel, type Box, largestBox, type Thumb } from '../core/crop.js'
import { debandLevel } from '../core/deband.js'
import {
  animatedCrop,
  animatedRotate,
  animatedTrim,
  cannotCompressMore,
  classifyWriteError,
  conversionFailed,
  corruptFormatSource,
  corruptSource,
  fileNotFound,
  heicDecoderUnavailable,
  isForgeError,
  notADirectory,
  notAFile,
  nothingToCrop,
  nothingToTrim,
  pathTooLong,
  permissionDenied,
  rawCameraUnsupported,
  rawDecoderUnavailable,
  resizeTooLarge,
  symlinkLoop,
  unreadablePath,
  unsupportedSource,
  withArticle,
} from '../core/errors.js'
import { FORMATS } from '../core/formats.js'
import { resizedSize, type Size, sizeOverLimit } from '../core/size.js'
import type {
  ConvertOptions,
  FormatId,
  ImageInfo,
  Job,
  Progress,
  Result,
  SourceInfo,
  Warning,
} from '../core/types.js'
import { displayName } from '../utils/display-path.js'
import { deband } from './deband.js'
import { decodedInput } from './decoded.js'
import { distinctColours, floydSteinberg } from './dither.js'
import { readHead } from './head.js'
import { heicDecodable, heicInfo, looksLikeHeic } from './heic.js'
import { loadSharp } from './libs.js'
import { rawDecodable, rawSize, sniffRaw } from './raw.js'
import type { Engine, Measurer } from './types.js'
import { UNKNOWN_HEAD_BYTES, unknownKind } from './unknown-kind.js'

const READS: ReadonlySet<FormatId> = new Set<FormatId>([
  'jpeg',
  'png',
  'webp',
  'avif',
  'heic',
  // Read everywhere, as HEIC is: sips decodes it on a Mac, the raw extension
  // elsewhere, and probing a RAW without either says how to get one
  // (engines/raw.ts, `rawDecodable`).
  'raw',
  'gif',
  'tiff',
])

/** heic and raw are absent deliberately: sharp encodes neither. */
const WRITES: ReadonlySet<FormatId> = new Set<FormatId>([
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'tiff',
])

const DIRECT: Record<string, FormatId> = {
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  gif: 'gif',
  tiff: 'tiff',
}

/**
 * Sharp reports HEIC and AVIF with the same format string. The compression
 * field is the only thing separating them, and getting it wrong would offer
 * HEIC as a writable target — which fails at encode time.
 */
function identify(path: string, meta: Metadata): FormatId {
  if (meta.format === 'heif') return meta.compression === 'av1' ? 'avif' : 'heic'
  const id = DIRECT[meta.format ?? '']
  if (!id) {
    throw unsupportedSource(
      path,
      meta.format ? `${withArticle(meta.format.toUpperCase())} image` : 'an unknown format',
    )
  }
  return id
}

/**
 * `stat`'s error taxonomy must be total, not partial: this is called
 * directly by the interactive shell (unlike the CLI's `resolveInputs`,
 * which stats every input up front and only ever forwards `probe` a path
 * already known to exist), so a typed or pasted path reaches this
 * unfiltered. Every errno not given a specific, well-worded error above
 * still becomes a `ForgeError` via `unreadablePath` — never a raw `Error`
 * left to escape as an unhandled rejection.
 */
async function probe(path: string): Promise<SourceInfo> {
  let stats: Awaited<ReturnType<typeof stat>>
  try {
    stats = await stat(path)
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw fileNotFound(path)
    if (code === 'EACCES' || code === 'EPERM') throw permissionDenied(path)
    if (code === 'ENOTDIR') throw notADirectory(path)
    if (code === 'ELOOP') throw symlinkLoop(path)
    if (code === 'ENAMETOOLONG') throw pathTooLong(path)
    throw unreadablePath(path, cause)
  }

  if (!stats.isFile()) throw notAFile(path)

  // Sharp gives an unreadable file the same message as a corrupt one and never
  // sets error.code, so readability has to be established before it is involved.
  try {
    await access(path, constants.R_OK)
  } catch {
    throw permissionDenied(path)
  }

  /**
   * HEIC is identified from its own container bytes and measured with `sips`,
   * never through Sharp.
   *
   * Sharp's prebuilt libvips has no HEVC decoder, so it cannot decode a HEIC's
   * pixels at all. Before 0.35.5 it could not even read a real photo's
   * metadata: an iPhone HEIC is a tiled grid cross-referenced through the
   * ISO-BMFF `iref` box, and older libheif rejected more than 16 references
   * as a security limit — a 12MP photo has 48 — so routing HEIC through
   * Sharp reported "Damaged image" for precisely the files people convert.
   * See engines/heic.ts.
   */
  if (await looksLikeHeic(path)) {
    if (!(await heicDecodable())) throw heicDecoderUnavailable(path)
    let info: Awaited<ReturnType<typeof heicInfo>>
    try {
      info = await heicInfo(path)
    } catch (cause) {
      // looksLikeHeic already read the ftyp box, so the format is known here
      // — unlike the generic sharp.metadata() failure below, this message
      // can and should say HEIC rather than falling back to "unrecognised".
      throw corruptFormatSource(path, 'heic', cause)
    }
    if (info.width === 0 || info.height === 0) throw corruptFormatSource(path, 'heic', undefined)
    return {
      kind: 'image',
      path,
      format: 'heic',
      width: info.width,
      height: info.height,
      bytes: stats.size,
      hasAlpha: info.hasAlpha,
      // A HEIC image sequence exists but Forge treats one photo as one frame;
      // the decode step hands Sharp a single still either way.
      frames: 1,
    }
  }

  /**
   * Camera RAW is identified from its own bytes too, before Sharp, which
   * would open most RAW files as a TIFF and report the preview inside them.
   * See engines/raw.ts.
   */
  const raw = await sniffRaw(path)
  if (raw) {
    if (!(await rawDecodable())) throw rawDecoderUnavailable(path)
    let size: Awaited<ReturnType<typeof rawSize>>
    try {
      size = await rawSize(path, raw)
    } catch (cause) {
      throw corruptFormatSource(path, 'raw', cause)
    }
    if (!size) throw rawCameraUnsupported(path)
    return {
      kind: 'image',
      path,
      format: 'raw',
      width: size.width,
      height: size.height,
      bytes: stats.size,
      hasAlpha: false,
      frames: 1,
    }
  }

  // Loaded here, after the HEIC and RAW branches, which are measured with
  // sips (or their extension, off a Mac) and never need Sharp to probe.
  const sharp = await loadSharp()
  let meta: Metadata
  try {
    meta = await sharp(path).metadata()
  } catch (cause) {
    // Sharp says the same of a BMP or a text file as of a broken JPEG, so the
    // first bytes tell the two apart.
    const kind = unknownKind(await readHead(path, UNKNOWN_HEAD_BYTES).catch(() => Buffer.alloc(0)))
    throw kind ? unsupportedSource(path, kind) : corruptSource(path, cause)
  }

  return {
    kind: 'image',
    path,
    format: identify(path, meta),
    // The upright size, which is what every pipeline produces (`.rotate()`
    // first) and so the only size the card, Resize and the file names can
    // honestly say. `meta.width` is the stored size, sideways for a phone photo.
    width: meta.autoOrient?.width ?? meta.width ?? 0,
    height: meta.autoOrient?.height ?? meta.height ?? 0,
    bytes: stats.size,
    hasAlpha: meta.hasAlpha ?? false,
    frames: meta.pages ?? 1,
  }
}

/**
 * The single place a target format is dispatched to a Sharp encoder call.
 * Exported so `engines/pdfium.ts` can reuse it for the PDF-rasterisation
 * path rather than keeping a second, divergent dispatch — a hand-rolled
 * `target === 'png' ? ... : ...` there once silently dropped PNG's
 * `compressionLevel: 9` and would have silently emitted JPEG bytes for any
 * third format `WRITES` ever gained, which is exactly the hardcoded
 * output-format decision invariant 2 exists to prevent.
 */
export function encode(
  pipeline: Sharp,
  target: FormatId,
  quality?: number,
  /** `/compress`'s own settings: a quantisable target is cut to a palette. */
  compress?: ConvertOptions['compress'],
): Sharp {
  const q = quality ?? FORMATS[target].defaultQuality
  if (compress && FORMATS[target].quantisable) return quantise(pipeline, target, quality, compress)
  switch (target) {
    case 'jpeg':
      return pipeline.jpeg({ quality: q, mozjpeg: true })
    case 'webp':
      return pipeline.webp({ quality: q })
    case 'avif':
      return pipeline.avif({ quality: q })
    case 'png':
      // sharp's `effort` option on PNG is not a CPU dial — it turns on
      // `palette: true`, which quantises to <=256 colours. `formats.ts`
      // declares PNG lossless, so encoding must actually be lossless.
      return pipeline.png({ compressionLevel: 9 })
    case 'gif':
      return pipeline.gif()
    case 'tiff':
      // The default `compression` is 'jpeg', which is lossy. `formats.ts`
      // declares TIFF lossless (hint: 'archival'), so the encoder must match.
      return pipeline.tiff({ compression: 'deflate' })
    case 'heic':
      throw new Error('heic is not writable; the capability graph should have prevented this')
    case 'raw':
      throw new Error('raw is not writable; the capability graph should have prevented this')
    case 'pdf':
      throw new Error('pdf is not an image target; the capability graph should have prevented this')
    case 'docx':
      throw new Error(
        'docx is not an image target; the capability graph should have prevented this',
      )
    case 'doc':
      throw new Error('doc is not an image target; the capability graph should have prevented this')
    default:
      throw new Error(
        `${target} is not an image target; the capability graph should have prevented this`,
      )
  }
}

/**
 * `encode`'s bytes. A lossless PNG is encoded twice, at once, and the smaller
 * kept. Row filtering (libpng choosing a filter per row) halves a photo or a
 * gradient (a 48 MP photo 13 MB → 6.2 MB, a 16-bit ramp 93 KB → 1 KB), but
 * makes flat screenshot art about 40% larger, where unfiltered rows compress
 * best. Neither wins everywhere; the smaller of the two is never bigger than
 * the unfiltered PNG Forge wrote before.
 */
export async function encodeBytes(
  pipeline: Sharp,
  target: FormatId,
  quality?: number,
  compress?: ConvertOptions['compress'],
): Promise<Buffer> {
  if (target !== 'png' || compress) {
    return await encode(pipeline, target, quality, compress).toBuffer()
  }
  const [plain, filtered] = await Promise.all([
    encode(pipeline.clone(), target).toBuffer(),
    pipeline.clone().png({ compressionLevel: 6, adaptiveFiltering: true }).toBuffer(),
  ])
  return filtered.length < plain.length ? filtered : plain
}

/**
 * PNG and GIF made smaller by losing something, which only `/compress` asks
 * for: `/convert` keeps both lossless.
 *
 * A PNG becomes a palette of at most 256 colours (libimagequant), `quality`
 * deciding how far the colours may drift. A GIF is a palette already, so what
 * it can give is between frames: at a lower quality a pixel that barely
 * changed from the last frame is left as it was (`interFrameMaxError`, 0–32),
 * which is where an animation's bytes go. No frame is dropped: one that comes
 * out the same as the frame before is merged into it, its time added on, so
 * the animation plays exactly as long.
 *
 * Flat colours unless dithering is asked for: dither scatters dots that
 * compress worse, and on flat art it measured twice the bytes.
 */
function quantise(
  pipeline: Sharp,
  target: FormatId,
  quality: number | undefined,
  { dither }: { dither: boolean },
): Sharp {
  const q = quality ?? 100
  const amount = dither ? 1 : 0
  if (target === 'gif') {
    return pipeline.gif({ interFrameMaxError: Math.round((32 * (100 - q)) / 100), dither: amount })
  }
  return pipeline.png({
    palette: true,
    quality: q,
    dither: amount,
    compressionLevel: 9,
    effort: 10,
  })
}

/**
 * The encoded bytes of `pipeline`: `encode`; for Remove banding in /edit the
 * picture smoothed first (`engines/deband.ts`, never an animation: the action
 * refuses one); or for Dither in /edit the
 * picture cut to a palette of at most `options.dither` colours and diffused
 * onto it (`engines/dither.ts`).
 *
 * The palette is the one libimagequant finds without dithering, so the colours
 * are the best few for the picture; the dots are Floyd–Steinberg's. An
 * animation, or a picture with transparency, takes libimagequant's own dither
 * instead: a dot pattern drawn per frame would flicker, and error diffused
 * through alpha has no good answer.
 */
/**
 * The 16-bit colourspace a 16-bit source keeps in a format that holds 16 bits
 * (PNG, TIFF). Sharp writes 8 bits unless it is asked, which cut a 16-bit
 * PNG to 8 in a conversion declared lossless.
 */
async function keptDepth(
  pipeline: Sharp,
  target: FormatId,
): Promise<'rgb16' | 'grey16' | undefined> {
  if (!FORMATS[target].deep) return undefined
  const { depth, space, channels } = await pipeline.metadata()
  if (depth !== 'ushort') return undefined
  return space === 'grey16' || (channels ?? 3) <= 2 ? 'grey16' : 'rgb16'
}

/**
 * A still picture's soft edges matted for a format whose pixels are either
 * see-through or solid (`hardAlpha`): a pixel half there or more is blended
 * onto `background` and made solid, one less is made see-through. Left to the
 * encoder, the cut kept the edge's own colour at full strength, and an
 * antialiased logo came out jagged. Smooth on the background colour, which
 * is what `--background` asks for; on another colour a thin fringe shows,
 * as from any matte. An animation is left as it was.
 */
export async function matted(pipeline: Sharp, background: string): Promise<Sharp> {
  if (!(await pipeline.metadata()).hasAlpha) return pipeline
  const { data, info } = await pipeline
    .clone()
    .withIccProfile('srgb')
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels !== 4) return pipeline
  const bg = parseHex(background) ?? { r: 255, g: 255, b: 255 }
  const under = [bg.r, bg.g, bg.b]
  let soft = false
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i] as number
    if (a === 0 || a === 255) continue
    soft = true
    if (a < 128) {
      data[i] = 0
      continue
    }
    for (let c = 0; c < 3; c++) {
      const at = i - 3 + c
      data[at] = Math.round(((data[at] as number) * a + (under[c] as number) * (255 - a)) / 255)
    }
    data[i] = 255
  }
  if (!soft) return pipeline
  const sharp = await loadSharp()
  const raw = { width: info.width, height: info.height, channels: 4 as const }
  return sharp(data, { raw }).withIccProfile('srgb')
}

async function encodeBuffer(
  pipeline: Sharp,
  target: FormatId,
  options: ConvertOptions,
  animated: boolean,
): Promise<Buffer> {
  if (FORMATS[target].hardAlpha && !animated) {
    pipeline = await matted(pipeline, options.background)
  }
  if (options.deband) {
    const sharp = await loadSharp()
    // sRGB first, as Dither does: the raw pixels leave without their profile.
    const { data, info } = await pipeline
      .clone()
      .withIccProfile('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true })
    let smoothed: Buffer = data
    debandLevel(options.deband).passes.forEach((pass, i) => {
      smoothed = deband(smoothed, info.width, info.height, info.channels, pass, i + 1)
    })
    const raw = { width: info.width, height: info.height, channels: info.channels }
    return await encodeBytes(
      sharp(smoothed, { raw }).withIccProfile('srgb'),
      target,
      options.quality,
      options.compress,
    )
  }
  const colours = options.dither
  if (colours === undefined || !FORMATS[target].quantisable) {
    const depth = options.compress ? undefined : await keptDepth(pipeline, target)
    const kept = depth ? pipeline.toColourspace(depth) : pipeline
    return await encodeBytes(kept, target, options.quality, options.compress)
  }
  const palette = (p: Sharp) =>
    target === 'gif'
      ? p.gif({ colours, dither: 0, effort: 10 })
      : p.png({ palette: true, colours, quality: 100, dither: 0, compressionLevel: 9, effort: 10 })
  const libimagequant = () =>
    target === 'gif'
      ? pipeline.gif({ colours, dither: 1, effort: 10 })
      : pipeline.png({
          palette: true,
          colours,
          quality: 100,
          dither: 1,
          compressionLevel: 9,
          effort: 10,
        })
  if (animated) return await libimagequant().toBuffer()

  const sharp = await loadSharp()
  // sRGB first, so the picture's own profile is applied before the raw pixels leave it.
  const flat = pipeline.clone().withIccProfile('srgb')
  const { data, info } = await flat.raw().toBuffer({ resolveWithObject: true })
  if (info.channels === 4) {
    for (let i = 3; i < data.length; i += 4)
      if (data[i] !== 255) return await libimagequant().toBuffer()
  }
  const rgb = info.channels === 3 ? data : stripAlpha(data)
  const cut = await palette(
    sharp(rgb, { raw: { width: info.width, height: info.height, channels: 3 } }),
  ).toBuffer()
  const quantised = await sharp(cut).removeAlpha().raw().toBuffer()
  const colourList = distinctColours(quantised, colours)
  if (!colourList) return await libimagequant().toBuffer()
  const dotted = floydSteinberg(rgb, info.width, info.height, colourList)
  return await palette(
    sharp(dotted, { raw: { width: info.width, height: info.height, channels: 3 } }).withIccProfile(
      'srgb',
    ),
  ).toBuffer()
}

/** An RGBA buffer's colours, three bytes a pixel. */
function stripAlpha(rgba: Buffer): Buffer {
  const out = Buffer.alloc((rgba.length / 4) * 3)
  for (let i = 0, o = 0; i < rgba.length; i += 4, o += 3) {
    out[o] = rgba[i] as number
    out[o + 1] = rgba[i + 1] as number
    out[o + 2] = rgba[i + 2] as number
  }
  return out
}

/**
 * Whether an encode to `target` keeps every frame of `source`: an animation
 * into a format that can animate, or a document's pages (a TIFF's) into a
 * format that holds pages. Pages are not frames: a scanned TIFF once became a
 * GIF animation, and a TIFF of it lost every page but the first.
 */
async function keepsFrames(source: SourceInfo, target: FormatId): Promise<boolean> {
  if (source.kind !== 'image' || source.frames < 2) return false
  if (!FORMATS[source.format].paged) return FORMATS[target].animatable
  return FORMATS[target].paged === true && (await samePages(source.path, source.frames))
}

/** Whether every page is the first's size: Sharp reads pages as one strip, which needs one width and height. */
async function samePages(path: string, pages: number): Promise<boolean> {
  const sharp = await loadSharp()
  const first = await sharp(path).metadata()
  for (let page = 1; page < pages; page++) {
    const m = await sharp(path, { page }).metadata()
    if (m.width !== first.width || m.height !== first.height) return false
  }
  return true
}

/**
 * Writes via a sibling temp file and renames. A crash mid-write can then never
 * leave a truncated file where a good one used to be, and overwriting in place
 * is safe because the original is only replaced once the new file is complete.
 */
export async function writeAtomic(bytes: Buffer, output: string): Promise<number> {
  const _dir = dirname(output)
  await prepareOutputDir(output)

  const temp = holdTemp(tempBeside(output))
  try {
    await writeFile(temp, bytes)
    await renameAtomic(temp, output)
    return bytes.length
  } catch (cause) {
    // `force` only swallows ENOENT. A cleanup failure (EACCES, EBUSY, ...)
    // must never replace the real write error that is about to be thrown.
    await rm(temp, { force: true }).catch(() => {})
    throw classifyWriteError(output, cause)
  } finally {
    releaseTemp(temp)
  }
}

/**
 * Builds the pipeline both callers encode from, up to but not including the
 * encode itself.
 *
 * Shared rather than duplicated so the correctness rules hold on both paths:
 * HEIC and RAW decoded through sips, `.rotate()` before anything else, alpha
 * flattened for a target that cannot carry it, EXIF stripped unless asked
 * for. A second copy of this would be a second place for those to drift.
 */
async function pipelineFor(
  source: SourceInfo,
  target: FormatId,
  options: ConvertOptions,
  animated: boolean,
  /**
   * The source already in memory, for the target-size search, which encodes
   * from the same bytes up to eight times. A HEIC or RAW arrives here
   * already decoded to PNG (see `readOnce`), so it skips the sips step.
   */
  input?: Buffer,
  /**
   * The size Resize writes, resolved once by the caller (`run`) from the
   * upright — and, with a trim or a crop, the cut — size. Passed in so this
   * never measures; a resize without one is only derivable when nothing is cut.
   */
  outputSize?: Size,
): Promise<{ pipeline: Sharp }> {
  // The image engine only ever builds a pipeline for an image — the registry
  // routes jobs to an engine by `reads`/`writes`, so a document source
  // reaching here would be a caller bug, not a condition a user can trigger.
  if (source.kind !== 'image') {
    throw new Error('pipelineFor received a non-image source')
  }

  /**
   * HEIC and RAW cannot be decoded by the bundled libvips (engines/heic.ts,
   * engines/raw.ts), so they are transcoded to PNG by `sips` first and the
   * ordinary pipeline runs on that (engines/decoded.ts, which keeps the last
   * few). Everything downstream is unchanged; only what Sharp opens differs.
   */
  const opened = input ?? (await decodedInput(source.path, source.format))

  const sharp = await loadSharp()
  let pipeline = sharp(opened, animated ? { animated: true } : {})

  // Rule 1: EXIF orientation, before anything else. Verified safe on
  // animated input — page count survives.
  //
  // Applies to a decoded HEIC or RAW too. Measured, because the opposite seemed
  // more likely: an oriented JPEG stored 40x80/orientation-6 becomes an
  // 80x40 HEIC with the rotation baked in, and `sips` then decodes that
  // back to a 40x80 PNG *carrying orientation 6* in an eXIf chunk. So the
  // intermediate needs rotating exactly like any other source, and
  // skipping it here shipped every HEIC photo on its side.
  pipeline = pipeline.rotate()

  // Trim or crop, then resize (specs 2026-10-12, 2026-10-13), on the upright
  // image: a crop's box is in upright pixels. Both sides are given to Sharp
  // with `fill`, so its own rounding never disagrees with the size the file
  // name and the card state.
  if (options.trim) pipeline = pipeline.trim()
  if (options.crop) {
    if (!options.crop.box) throw new Error('pipelineFor needs the crop placed (run does it)')
    pipeline = pipeline.extract(options.crop.box)
  }
  if (options.resize) {
    if (!outputSize && (options.trim || options.crop)) {
      throw new Error('pipelineFor needs the resolved size to resize a cut image')
    }
    const size = outputSize ?? resizedSize(source, options.resize)
    pipeline = pipeline.resize(size.width, size.height, { fit: 'fill' })
  }
  // Rotate, last: the crop's box and the resize are of the upright picture.
  // Sharp keeps the EXIF orientation applied above when an angle follows it.
  if (options.rotate) pipeline = pipeline.rotate(options.rotate)

  // Rule 2: composite onto a background when the target has no alpha channel.
  if (source.hasAlpha && !FORMATS[target].hasAlpha) {
    pipeline = pipeline.flatten({ background: options.background })
  }

  // Rule 3: strip EXIF/GPS by default, always keep the colour profile so
  // colours do not shift on wide-gamut displays.
  pipeline = options.keepMetadata ? pipeline.keepMetadata() : pipeline.keepIccProfile()
  // Except where a kept profile would be wrong: a CMYK source's print profile
  // cannot describe the RGB it is written as (kept, colours came out ~14%
  // too saturated), and a format with no profile shows P3 or Adobe RGB
  // numbers as sRGB, faded. Both are matched to sRGB instead. A picture with
  // no profile is sRGB already: matched anyway, a 16-bit one came out wrong.
  // Unreadable here, it fails in the encode, where the error is named.
  const { space, icc } = await pipeline
    .metadata()
    .catch(() => ({ space: undefined, icc: undefined }))
  if (space === 'cmyk' || (FORMATS[target].noProfile && icc)) {
    pipeline = pipeline.withIccProfile('srgb')
  }

  return { pipeline }
}

/**
 * Decodes any readable image to an upright PNG at `dest`, for an extension to
 * read. Goes through `pipelineFor`, so EXIF rotation (rule 1) and the HEIC
 * path are the ones every conversion uses; the first frame only.
 */
export async function decodeToPng(source: SourceInfo, dest: string): Promise<void> {
  const options: ConvertOptions = { background: '#ffffff', keepMetadata: false }
  const { pipeline } = await pipelineFor(source, 'png', options, false)
  await pipeline.png({ compressionLevel: 1 }).toFile(dest)
}

/**
 * Encodes without touching the disk.
 *
 * The target-size search calls this once per attempt and only ever needs the
 * byte count, so writing a temp file each time would be wasted I/O — and one
 * left behind by a failed attempt would be litter.
 */
export async function encodeToBuffer(
  source: SourceInfo,
  target: FormatId,
  options: ConvertOptions,
): Promise<Buffer> {
  // Every frame, as the conversion keeps them: a size measured from the
  // first frame of an animation is a size nobody will get.
  const keep = await keepsFrames(source, target)
  const { pipeline } = await pipelineFor(source, target, options, keep)
  return await encodeBuffer(pipeline, target, options, keep)
}

export interface ImageMeasure {
  /** The size after EXIF rotation. */
  upright: Size
  /** What a trim would leave; `'nothing'` when there are no empty edges. */
  trimmed: Size | 'nothing' | 'animated'
}

/**
 * What Trim and Resize need to know about an image: its upright size, and
 * what a trim would leave of it. The trim is really run, on the upright
 * pixels, because "empty" is a question about pixels the probe never reads.
 * An animation is not measured; Trim does not apply to one.
 */
export async function measureImage(
  source: ImageInfo,
  /** Measure an animation's first frame: it is all a still output keeps. */
  opts: { firstFrame?: boolean } = {},
): Promise<ImageMeasure> {
  const upright = { width: source.width, height: source.height }
  if (source.frames > 1 && !opts.firstFrame) return { upright, trimmed: 'animated' }
  // Sharp trims nothing under 3×3 (it throws): nothing to trim there.
  if (upright.width < 3 || upright.height < 3) return { upright, trimmed: 'nothing' }

  const opened = await decodedInput(source.path, source.format)
  try {
    const sharp = await loadSharp()
    // Encoded at quality 1 only because Sharp reports the trimmed size with the
    // encoded buffer; the bytes are thrown away.
    const { info } = await sharp(opened)
      .rotate()
      .trim()
      .jpeg({ quality: 1 })
      .toBuffer({ resolveWithObject: true })
    return info.width === upright.width && info.height === upright.height
      ? { upright, trimmed: 'nothing' }
      : { upright, trimmed: { width: info.width, height: info.height } }
  } catch (cause) {
    throw isForgeError(cause) ? cause : conversionFailed(source.path, cause, source.format)
  }
}

/** What the crop preview reads, once per source: the upright size, and a thumbnail. */
export interface CropView {
  size: Size
  thumb: Thumb
}

/** The thumbnail's long side: enough for the preview's dots and for attention. */
const CROP_VIEW_SIDE = 1024

/**
 * The upright image decoded once to at most 1024 px on its long side (never
 * enlarged), as raw RGB, and its alpha when any of it is see-through: the
 * colours under transparency are hidden (often black, or a removed
 * background's), so the preview draws them on a checkerboard and attention
 * never sees them. Through `pipelineFor`, so the HEIC path and EXIF rotation
 * are the ones every conversion uses.
 */
export async function loadCropView(source: ImageInfo): Promise<CropView> {
  const options: ConvertOptions = { background: '#ffffff', keepMetadata: false }
  const { pipeline } = await pipelineFor(source, 'png', options, false)
  try {
    const { data, info } = await pipeline
      .resize(CROP_VIEW_SIDE, CROP_VIEW_SIDE, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const n = info.width * info.height
    const c = info.channels
    const rgb = new Uint8Array(n * 3)
    const alpha = new Uint8Array(n)
    let clear = false
    for (let i = 0; i < n; i++) {
      // Grey and alpha (two channels) spreads its grey to all three.
      for (let k = 0; k < 3; k++) rgb[i * 3 + k] = data[i * c + (c >= 4 ? k : 0)] ?? 0
      alpha[i] = data[i * c + c - 1] ?? 255
      if (alpha[i] !== 255) clear = true
    }
    return {
      size: { width: source.width, height: source.height },
      thumb: { width: info.width, height: info.height, rgb, ...(clear ? { alpha } : {}) },
    }
  } catch (cause) {
    throw isForgeError(cause) ? cause : conversionFailed(source.path, cause, source.format)
  }
}

/** What transparency is laid on for attention: flat and colourless, so it holds nothing to find. */
const ATTENTION_UNDER = 128

/**
 * Where the largest box of `aspect` goes: Sharp's attention strategy on the
 * thumbnail, its offset scaled back to full size. Attention is a guess (it can
 * prefer a bright sky to a person), which is why the shell shows a preview.
 * A transparent thumbnail is flattened onto mid grey first: attention reads
 * RGB only, and the colours under transparency (a removed background's) would
 * otherwise pull the box towards what is no longer there.
 */
export async function guessCrop(view: CropView, aspect: Aspect): Promise<Box> {
  const { thumb, size } = view
  const small = largestBox(thumb, aspect)
  const sharp = await loadSharp()
  const { info } = await sharp(seenOnGrey(thumb), {
    raw: { width: thumb.width, height: thumb.height, channels: 3 },
  })
    .resize(small.width, small.height, { fit: 'cover', position: sharp.strategy.attention })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const box = largestBox(size, aspect)
  // Sharp reports where it cut as a negative offset (or 0).
  const left = Math.round((-(info.cropOffsetLeft ?? 0) * size.width) / thumb.width)
  const top = Math.round((-(info.cropOffsetTop ?? 0) * size.height) / thumb.height)
  return {
    ...box,
    left: Math.min(Math.max(left, 0), size.width - box.width),
    top: Math.min(Math.max(top, 0), size.height - box.height),
  }
}

/** The thumbnail's RGB with any transparency laid on `ATTENTION_UNDER` grey. */
function seenOnGrey(thumb: Thumb): Uint8Array {
  const { alpha } = thumb
  if (!alpha) return thumb.rgb
  const out = new Uint8Array(thumb.rgb.length)
  for (let i = 0; i < out.length; i++) {
    const a = (alpha[Math.floor(i / 3)] ?? 255) / 255
    out[i] = Math.round(ATTENTION_UNDER + ((thumb.rgb[i] ?? 0) - ATTENTION_UNDER) * a)
  }
  return out
}

async function run(job: Job, onPhase: (progress: Progress) => void): Promise<Result> {
  if (job.op !== 'convert') {
    throw new Error(`image engine cannot ${job.op}`)
  }
  const source = job.sources[0]
  const output = job.outputs[0]

  // Same reasoning as pipelineFor: the registry only ever routes an image
  // source to this engine.
  if (source.kind !== 'image') {
    throw new Error('the image engine cannot convert a document source')
  }

  const spec = FORMATS[job.target]
  const warnings: Warning[] = []

  onPhase({ phase: 'reading' })
  const isAnimated = source.frames > 1
  const keepFrames = await keepsFrames(source, job.target)

  // Rule 4: never drop frames, or pages, silently.
  if (isAnimated && !keepFrames) {
    warnings.push(
      FORMATS[source.format].paged
        ? {
            code: 'pages-dropped',
            message: spec.paged
              ? `${displayName(source.path)} has ${source.frames} pages of different sizes. Only the first page was converted.`
              : `${displayName(source.path)} has ${source.frames} pages, and ${spec.label} holds one. Only the first page was converted.`,
          }
        : {
            code: 'animation-flattened',
            message:
              `${displayName(source.path)} has ${source.frames} frames, ` +
              `and ${spec.label} cannot animate. Only the first frame was converted.`,
          },
    )
  }

  // Trim, crop and resize are decided here, once, before anything is
  // written: the refusals, the "nothing trimmed/cropped" warnings, where the
  // crop goes, and the size the pipeline gets.
  let options = job.options
  let outputSize: Size | undefined
  // A multi-page TIFF is refused as pages, not as an animation. Only where
  // the frames are kept: into a format of one picture (a preset's JPEG), the
  // first frame is all there is, and it is cut like any still.
  const pages = FORMATS[source.format].paged ? source.frames : undefined
  if (options.rotate && keepFrames) throw animatedRotate(source.path, pages)
  if (options.trim || options.crop || options.resize) {
    let base: Size = { width: source.width, height: source.height }
    if (options.trim && options.crop) throw new Error('a job cannot both trim and crop')
    if (options.crop) {
      if (keepFrames) throw animatedCrop(source.path, pages)
      const { aspect } = options.crop
      const whole = (b: Box) => b.width === source.width && b.height === source.height
      const largest = largestBox(base, aspect)
      // Placing is only worth a decode when there is somewhere to place it.
      const box =
        options.crop.box ??
        (whole(largest) ? largest : await guessCrop(await loadCropView(source), aspect))
      if (whole(box)) {
        if (!options.resize) throw nothingToCrop(source.path, aspectLabel(aspect))
        warnings.push({
          code: 'nothing-cropped',
          message: `${displayName(source.path)} is already ${aspectLabel(aspect)}; resized only.`,
        })
        const { crop: _, ...rest } = options
        options = rest
      } else {
        options = { ...options, crop: { aspect, box } }
        base = { width: box.width, height: box.height }
      }
    }
    if (options.trim) {
      if (keepFrames) throw animatedTrim(source.path, pages)
      const { trimmed } = await measureImage(source, { firstFrame: isAnimated })
      if (trimmed === 'nothing') {
        if (!options.resize) throw nothingToTrim(source.path)
        warnings.push({
          code: 'nothing-trimmed',
          message: `${displayName(source.path)} has no empty edges; resized only.`,
        })
        // Nothing to take off: not asked of Sharp, which refuses a tiny image.
        const { trim: _, ...rest } = options
        options = rest
      } else if (trimmed !== 'animated') {
        base = trimmed
      }
    }
    if (options.resize) {
      outputSize = resizedSize(base, options.resize)
      if (sizeOverLimit(outputSize)) throw resizeTooLarge(source.path, outputSize)
    }
  }

  onPhase({ phase: 'decoding' })
  const { pipeline } = await pipelineFor(
    source,
    job.target,
    options,
    keepFrames,
    undefined,
    outputSize,
  )

  try {
    // A folder that cannot be written is found before a long encode, not after.
    await prepareOutputDir(output)
    // Encoded in memory, then written: Sharp encodes as it streams into a
    // file, so writing straight from the pipeline would report "writing"
    // for the whole of an encode that has not happened yet. The phases the
    // shell shows (W5) are the true ones only if each is its own step.
    onPhase({ phase: 'encoding' })
    const encoded = await encodeBuffer(pipeline, job.target, options, keepFrames)

    // `/compress` promises smaller. Refused before the write, so a bigger
    // file never lands, not even for a moment.
    if (options.compress && encoded.length >= source.bytes) {
      throw cannotCompressMore(source.path, source.bytes, encoded.length)
    }

    onPhase({ phase: 'writing' })
    const outputBytes = await writeAtomic(encoded, output)
    return { job, outputBytes, warnings }
  } catch (cause) {
    // `writeAtomic` already names what it knows — an undirectory-able
    // destination becomes `outputInvalid` ("Cannot write there / Check that
    // the path is valid and that you have permission"). Wrapping that in the
    // generic `conversionFailed` threw away the better message and replaced
    // its hint with "run again with --debug", which the interactive shell has
    // no equivalent for. Only an unnamed failure gets the generic wrapper;
    // `run.ts` makes the same distinction the same way.
    throw isForgeError(cause) ? cause : conversionFailed(source.path, cause, source.format)
  }
}

/**
 * The source's bytes, read once for a search that encodes from them
 * repeatedly. A HEIC or RAW is decoded through sips here, once, and handed on
 * as the decoded PNG. Per attempt that decode was the most expensive step.
 *
 * Bytes rather than decoded pixels on purpose: encoding from a buffer runs
 * the same libvips decode as encoding from the file, so every measured size
 * is byte-identical to the real encode, and the quality the search settles on
 * cannot move (spec §3).
 */
async function readOnce(source: ImageInfo): Promise<Buffer> {
  const opened = await decodedInput(source.path, source.format)
  return typeof opened === 'string' ? await readFile(opened) : opened
}

/**
 * One rung: an image has a single lever, quality.
 *
 * The resolution ladder lives in the PDF engine, which is the only module that
 * knows why 150 → 120 → 96 → 72 and not some other sequence.
 */
async function measurer(job: Job): Promise<Measurer | undefined> {
  if (job.op !== 'convert') return undefined
  // A lossless target has no quality to search: `encode` ignores quality for
  // PNG, GIF and TIFF, so every attempt would measure the same bytes.
  // Declining makes `runPlan` refuse with a reason instead of "searching" a
  // dial that is not connected to anything. `/compress` connects one to PNG
  // and GIF.
  const spec = FORMATS[job.target]
  if (!spec.lossy && !(spec.quantisable && job.options.compress)) return undefined
  const source = job.sources[0]
  if (source.kind !== 'image') return undefined

  const input = await readOnce(source)
  const keep = await keepsFrames(source, job.target)
  return {
    ladder: [{}],
    measure: async (options) => {
      const { pipeline } = await pipelineFor(source, job.target, options, keep, input)
      return (await encodeBuffer(pipeline, job.target, options, keep)).length
    },
  }
}

export const imageEngine: Engine = {
  id: 'image',
  reads: READS,
  writes: WRITES,
  ops: new Set<Job['op']>(['convert']),
  probe,
  run,
  measurer,
}
