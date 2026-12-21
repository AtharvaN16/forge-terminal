import { readFile, rm, stat } from 'node:fs/promises'
import type { PDFDocument } from 'pdf-lib'
import { writeAtomic } from '../core/atomic.js'
import { cannotCompressMore, emptySelection } from '../core/errors.js'
import { FORMATS } from '../core/formats.js'
import { cutsToRanges, normalisePages } from '../core/pages.js'
import type {
  DocumentInfo,
  FormatId,
  ImageInfo,
  Job,
  Progress,
  Result,
  Warning,
} from '../core/types.js'
import { displayName } from '../utils/display-path.js'
import { decodedInput } from './decoded.js'
import { readHead } from './head.js'
import { lazy, loadPdfLib, loadSharp, quietPdfLib } from './libs.js'
import {
  joinLocks,
  type Lock,
  type LockNeeds,
  openLocked,
  restoreForm,
  sealLocked,
} from './pdf-lock.js'
import { copyPagesWithStructure } from './pdf-structure.js'
import type { Engine, Measurer } from './types.js'

/**
 * `compressPdf` and `surveyDocument` live in core but import pdf-lib and Sharp
 * at their own top level, so the module loads on first use, the same as the
 * libraries in libs.ts.
 */
const loadPdfCompress = lazy(() => import('../core/pdf-compress.js'))

const READS: ReadonlySet<FormatId> = new Set<FormatId>([
  'pdf',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'tiff',
  // Decoded by the system first, as for every other target (engines/decoded.ts).
  'heic',
  'raw',
])
const WRITES: ReadonlySet<FormatId> = new Set<FormatId>(['pdf'])

/**
 * Load a document for inspection.
 *
 * `ignoreEncryption` is deliberate: an encrypted PDF must probe successfully
 * and report `encrypted: true`, so the flow can refuse it with a message that
 * names the fix. Failing here instead would surface as "not a format Forge
 * reads", which is both wrong and unactionable.
 */
async function load(path: string): Promise<PDFDocument> {
  const pdfLib = await loadPdfLib()
  const bytes = await readFile(path)
  return quietPdfLib(() => pdfLib.PDFDocument.load(bytes, { ignoreEncryption: true }))
}

/**
 * How far into a file a PDF's `%PDF-` header may start. Junk before the
 * header is allowed, but only so much: pdfium looks no further than offset
 * 1024 (measured against @hyzyla/pdfium — 1024 opens, 1025 does not), and
 * the PDF spec's implementation notes give the same limit. pdf-lib would
 * search the whole file, but a PDF pdfium cannot open is one Forge cannot
 * render either.
 */
const HEADER_WITHIN = 1024
const HEADER = Buffer.from('%PDF-', 'latin1')

/**
 * Whether a file could be a PDF, from its first kilobyte. Checked before the
 * whole file is read and parsed: probing tries this engine on every file the
 * image and media engines decline, and a 1.5 GB disk image should not be read
 * end to end to learn it is not a PDF.
 */
async function hasPdfHeader(path: string): Promise<boolean> {
  const head = await readHead(path, HEADER_WITHIN + HEADER.length)
  return head.indexOf(HEADER) !== -1
}

async function probe(path: string): Promise<DocumentInfo> {
  // A plain Error, as pdf-lib's own parse error was: not a ForgeError, so
  // registry.ts still surfaces the image engine's better-worded one.
  if (!(await hasPdfHeader(path))) throw new Error(`${path} is not a PDF`)
  const { surveyDocument } = await loadPdfCompress()
  const doc = await load(path)
  const { size } = await stat(path)
  return {
    kind: 'document',
    path,
    format: 'pdf',
    bytes: size,
    pages: doc.getPageCount(),
    encrypted: doc.isEncrypted,
    // Surveyed from the document already parsed above rather than by reading
    // the file a second time: probing runs on every drop, and parsing a large
    // PDF twice to answer one question is lag the user feels.
    images: surveyDocument(doc),
  }
}

/**
 * The sources one job reads, opened: a locked PDF through Apple's PDFKit with
 * the job's password (engines/pdf-lock.ts), refused where that cannot be done
 * (off a Mac), with a message that names the fix. Each output is then locked
 * the way its sources were: the strictest of their locks, the same password.
 */
class Opened {
  private readonly locks: Lock[] = []
  constructor(
    private readonly password: string | undefined,
    private readonly needs: LockNeeds,
  ) {}

  /** The file's bytes, unlocked if it was locked. */
  async bytes(source: { path: string; encrypted?: boolean }): Promise<Uint8Array> {
    if (!source.encrypted) return readFile(source.path)
    const { bytes, lock } = await openLocked(source.path, this.password, this.needs)
    if (lock) this.locks.push(lock)
    return bytes
  }

  async load(source: { path: string; encrypted?: boolean }): Promise<PDFDocument> {
    if (!source.encrypted) return load(source.path)
    const pdfLib = await loadPdfLib()
    const bytes = await this.bytes(source)
    const doc = await quietPdfLib(() => pdfLib.PDFDocument.load(bytes))
    await restoreForm(doc)
    return doc
  }

  /** `bytes` as they will be written: locked again if any source was. */
  async seal(bytes: Uint8Array, output: string): Promise<Uint8Array> {
    const lock = joinLocks(this.locks)
    return lock ? sealLocked(bytes, this.password, lock, output) : bytes
  }
}

/**
 * pdf-lib embeds JPEG and PNG and nothing else. Anything else is decoded to
 * PNG first, the same two-step `heic.ts` uses — one extra decode, no new
 * dependency, and the alternative is refusing formats the capability graph
 * has already offered.
 *
 * Invariant 4: `.rotate()` before anything else. pdf-lib does not read EXIF
 * orientation itself, so embedding raw JPEG/PNG bytes unconditionally would
 * ship every phone photo sideways — the exact bug `image.ts`'s Rule 1 exists
 * to prevent, reintroduced here in a new file.
 *
 * The fix is deliberately not "always decode through Sharp": that would cost
 * every JPEG a re-encode generation (and, if re-encoded as PNG, a size
 * change) to correct a minority of files. Instead only a source that
 * genuinely carries a non-trivial orientation tag pays for the decode.
 *
 * A rotated JPEG is re-encoded back to JPEG, at `FORMATS.jpeg.defaultQuality`
 * /mozjpeg — the same quality this engine already
 * accepts for every JPEG target it produces. Re-encoding as PNG instead was
 * tried first and reverted: unlike `heic.ts`'s PNG intermediate, which is
 * immediately re-compressed to whatever the user asked for at their chosen
 * quality, PNG here would be the *terminal* artifact (`job.options.quality`
 * is never consulted by this file), so "avoid a second lossy generation"
 * bought a categorical size-class jump — a real photo measured ~7-9x larger
 * as PNG than the JPEG re-encode below, both against the same source — not
 * avoided one. Forge already accepts a second lossy JPEG generation for
 * every other conversion this engine performs, so refusing it in only this
 * one path was inconsistent with the tool's own established behaviour.
 *
 * What that argument does NOT establish: that a second q82 generation is
 * perceptually harmless. It is reasoned from consistency, not measured — no
 * SSIM or visual diff was run. The sizes below were measured; the quality
 * claim was not. Recorded so a later reader does not mistake one for the other.
 *
 * A rotated PNG stays PNG: lossless-to-lossless has no quality trade to
 * weigh. Every other source format (webp/avif/gif/tiff) was already being
 * decoded through Sharp to become PNG regardless of orientation, so folding
 * `.rotate()` into that same call is free — `.rotate()` with no arguments is
 * sharp's EXIF auto-orient and a no-op when there is nothing to apply.
 */
async function embedBytes(doc: PDFDocument, source: ImageInfo, raw: Buffer, page = 0) {
  const sharp = await loadSharp()
  const embeddable = source.format === 'jpeg' || source.format === 'png'
  const meta = await sharp(raw, { page }).metadata()

  if (embeddable && (meta.orientation === undefined || meta.orientation === 1)) {
    const image = source.format === 'jpeg' ? await doc.embedJpg(raw) : await doc.embedPng(raw)
    return await withProfile(doc, image, meta.icc)
  }

  // The profile goes with the pixels: kept as it is, except CMYK's, which
  // cannot describe the RGB Sharp writes, so that is matched to sRGB.
  const decoded = sharp(raw, { page }).rotate()
  const profiled = meta.space === 'cmyk' ? decoded.withIccProfile('srgb') : decoded.keepIccProfile()
  const bytes =
    source.format === 'jpeg'
      ? await profiled.jpeg({ quality: FORMATS.jpeg.defaultQuality, mozjpeg: true }).toBuffer()
      : await profiled.png().toBuffer()
  const image = source.format === 'jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes)
  return await withProfile(doc, image, (await sharp(bytes).metadata()).icc)
}

/** The channels an ICC profile describes, from its header's colour space. */
const PROFILE_CHANNELS: Record<string, number> = { 'RGB ': 3, CMYK: 4, GRAY: 1 }

/**
 * Gives an embedded picture its own colour profile. pdf-lib writes every
 * picture as DeviceRGB (or DeviceCMYK) with no profile, so a P3 or Adobe RGB
 * photo's numbers were read as sRGB and looked faded, and a CMYK one looked
 * different in every viewer. An `/ICCBased` colour space is the PDF's way to
 * carry the profile. A profile that does not fit the picture's colour space
 * is left out: the picture keeps pdf-lib's device space.
 */
async function withProfile(
  doc: PDFDocument,
  image: Awaited<ReturnType<PDFDocument['embedPng']>>,
  icc: Buffer | undefined,
) {
  const channels =
    icc && icc.length > 20 ? PROFILE_CHANNELS[icc.toString('latin1', 16, 20)] : undefined
  if (!icc || !channels) return image
  await image.embed()
  const { PDFName, PDFRawStream } = await loadPdfLib()
  const stream = doc.context.lookup(image.ref)
  if (!(stream instanceof PDFRawStream)) return image
  const device = stream.dict.get(PDFName.of('ColorSpace'))
  const fits = { 1: 'DeviceGray', 3: 'DeviceRGB', 4: 'DeviceCMYK' }[channels]
  if (!(device instanceof PDFName) || device.asString() !== `/${fits}`) return image
  const profile = doc.context.register(doc.context.flateStream(icc, { N: channels }))
  stream.dict.set(PDFName.of('ColorSpace'), doc.context.obj([PDFName.of('ICCBased'), profile]))
  return image
}

/**
 * A picture's bytes for `embedBytes`: the file, or — for HEIC and camera RAW,
 * which Sharp cannot open — the PNG the system decoded it to. That PNG keeps
 * the photo's orientation as EXIF, so `embedBytes` still rotates it.
 */
async function pixelsOf(source: ImageInfo): Promise<Buffer> {
  // A JPEG goes in as it is, CMYK included: a PDF holds CMYK, and print keeps
  // its inks. `decodedInput` would match a CMYK one to sRGB, as PNG bytes.
  if (source.format === 'jpeg') return readFile(source.path)
  const input = await decodedInput(source.path, source.format)
  return typeof input === 'string' ? readFile(input) : input
}

/**
 * Each picture of a source as a page of `doc`, sized to it: every page of a
 * document's (a TIFF's), and an animation's first frame, with the warning
 * that says what was left out.
 */
async function addPictures(
  doc: PDFDocument,
  source: ImageInfo,
  raw: Buffer,
  verb: 'converted' | 'merged',
  warnings: Warning[],
): Promise<void> {
  const pages = FORMATS[source.format].paged ? source.frames : 1
  if (source.frames > 1 && pages === 1) {
    // Rule 4 (spec): never drop frames silently. A PDF page has no concept
    // of animation, so any source with more than one frame loses everything
    // past the first — the same warning `image.ts` raises for a lossless
    // target that cannot animate either, reusing its code.
    warnings.push({
      code: 'animation-flattened',
      message:
        `${displayName(source.path)} has ${source.frames} frames, and ` +
        `${FORMATS.pdf.label} cannot animate. Only the first frame was ${verb}.`,
    })
  }
  for (let page = 0; page < pages; page++) {
    const embedded = await embedBytes(doc, source, raw, page)
    doc
      .addPage([embedded.width, embedded.height])
      .drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height })
  }
}

/**
 * A page for each picture (each page of a TIFF), sized to it, holding it at its native
 * resolution — the inbound half of phase 4a. `outputs`/`sources` are single
 * because `convert` is defined that way (see `core/types.ts`); a multi-image
 * PDF is a `merge` of several single-image PDFs, not a variant of this.
 *
 * `job.options` (background, keepMetadata) is accepted by the job shape but
 * never consulted here: `embedPng`'s SMask already carries alpha, so there
 * is nothing to flatten (unlike `image.ts`'s Rule 2), and pdf-lib strips
 * source metadata by construction, so "keep metadata" has nothing to act on.
 */
async function imageToPdf(
  job: Extract<Job, { op: 'convert' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  // Same reasoning as `image.ts`'s analogous guard: the registry routes a
  // job to this engine by `reads`/`writes`, but `pdf` is offered as a
  // same-format target for a PDF source the way any format is offered for
  // itself (recompression) — and unlike an image, a PDF source has no
  // pixels to embed. Without this, it reaches `embedBytes` and fails as an
  // opaque Sharp decode error instead of a named one.
  if (source.kind !== 'image') {
    throw new Error(
      // Unreachable while a convert job carries exactly one source: a
      // document source is routed to `compressDocument` before this runs.
      // Kept as a defensive throw so a future multi-source convert cannot
      // reach `sharp()` with PDF bytes and die on a raw decode error.
      'the pdf engine cannot embed a document source',
    )
  }

  const warnings: Warning[] = []
  onPhase({ phase: 'reading' })
  const raw = await pixelsOf(source)

  onPhase({ phase: 'encoding' })
  const pdfLib = await loadPdfLib()
  const doc = await pdfLib.PDFDocument.create()
  await addPictures(doc, source, raw, 'converted', warnings)

  onPhase({ phase: 'writing' })
  const outputBytes = await writeAtomic(job.outputs[0], await doc.save())
  return { job, outputBytes, warnings }
}

async function merge(
  job: Extract<Job, { op: 'merge' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const opened = new Opened(job.password, 'assembly')
  const pdfLib = await loadPdfLib()
  const out = await pdfLib.PDFDocument.create()

  const warnings: Warning[] = []
  for (const source of job.sources) {
    onPhase({ phase: 'reading' })
    // A picture is one page, sized to it, as `imageToPdf` makes it — so
    // `forge *.jpg --merge` is one PDF without a PDF per picture first.
    if (source.kind === 'image') {
      await addPictures(out, source, await pixelsOf(source), 'merged', warnings)
      continue
    }
    const src = await opened.load(source)
    await copyPagesWithStructure(out, src, src.getPageIndices())
  }

  onPhase({ phase: 'writing' })
  const bytes = await opened.seal(await out.save(), job.outputs[0])
  const outputBytes = await writeAtomic(job.outputs[0], bytes)
  return { job, outputBytes, warnings }
}

/**
 * `cutsToRanges` silently normalises its input (dedupes, sorts, drops
 * out-of-range cuts) rather than validating it, so a `cuts` list that arrived
 * unsorted or with duplicates still produces a correct partition here.
 *
 * Every output is written before any is kept. A split that fails half way
 * through must not leave a folder of partial results (invariant 6).
 */
async function split(
  job: Extract<Job, { op: 'split' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  const opened = new Opened(job.password, 'assembly')
  const pdfLib = await loadPdfLib()

  onPhase({ phase: 'reading' })
  const src = await opened.load(source)
  const ranges = cutsToRanges(job.cuts, src.getPageCount())

  const written: string[] = []
  let outputBytes = 0
  try {
    for (const [i, range] of ranges.entries()) {
      const out = await pdfLib.PDFDocument.create()
      const indices = Array.from({ length: range.to - range.from + 1 }, (_, n) => range.from + n)
      await copyPagesWithStructure(out, src, indices)

      const path = job.outputs[i]
      if (path === undefined) {
        throw new Error(
          `split produced ${ranges.length} parts but was given ${job.outputs.length} outputs`,
        )
      }
      outputBytes += await writeAtomic(path, await opened.seal(await out.save(), path))
      written.push(path)
      onPhase({ phase: 'page', done: i + 1, total: ranges.length })
    }
  } catch (e) {
    await Promise.all(written.map((p) => rm(p, { force: true })))
    throw e
  }

  return { job, outputBytes, warnings: [] }
}

/** Copy an explicit page list into a new document, in the order given, with its fields and bookmarks. */
async function pagesInto(src: PDFDocument, indices: number[]): Promise<Uint8Array> {
  const pdfLib = await loadPdfLib()
  const out = await pdfLib.PDFDocument.create()
  await copyPagesWithStructure(out, src, indices)
  return out.save()
}

async function extract(
  job: Extract<Job, { op: 'extract' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  if (job.pages.length === 0) {
    throw emptySelection('That extract selects no pages.')
  }
  const opened = new Opened(job.password, 'assembly')

  onPhase({ phase: 'reading' })
  const src = await opened.load(source)
  // The same function `extractAction.plan` names the outputs from, so
  // `outputs[i]` is always the file named for `wanted[i]` (see
  // `core/pages.ts`'s `normalisePages`).
  const wanted = normalisePages(job.pages)

  const written: string[] = []
  let outputBytes = 0
  try {
    if (!job.separate) {
      onPhase({ phase: 'writing' })
      const path = job.outputs[0] as string
      outputBytes = await writeAtomic(path, await opened.seal(await pagesInto(src, wanted), path))
      written.push(path)
    } else {
      for (const [i, page] of wanted.entries()) {
        const path = job.outputs[i] as string
        outputBytes += await writeAtomic(
          path,
          await opened.seal(await pagesInto(src, [page]), path),
        )
        written.push(path)
        onPhase({ phase: 'page', done: i + 1, total: wanted.length })
      }
    }
  } catch (e) {
    await Promise.all(written.map((p) => rm(p, { force: true })))
    throw e
  }

  return { job, outputBytes, warnings: [] }
}

/**
 * Exact inverse of `extract`: the kept set is everything not in `job.pages`.
 * Refuses to write an empty document, the same way `extract` refuses an
 * empty selection — deleting every page is the delete-side of that case.
 */
async function deletePages(
  job: Extract<Job, { op: 'delete' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  const opened = new Opened(job.password, 'assembly')

  onPhase({ phase: 'reading' })
  const src = await opened.load(source)
  const drop = new Set(job.pages)
  const keep = src.getPageIndices().filter((i) => !drop.has(i))
  if (keep.length === 0) {
    throw emptySelection('That would delete every page.')
  }

  onPhase({ phase: 'writing' })
  const outputBytes = await writeAtomic(
    job.outputs[0],
    await opened.seal(await pagesInto(src, keep), job.outputs[0]),
  )
  return { job, outputBytes, warnings: [] }
}

/**
 * Rotation is *additive*.
 *
 * A page already at 90° rotated by another quarter turn must land at 180°.
 * Setting the angle absolutely would silently discard a rotation the
 * document already carried — the same class of bug as ignoring EXIF
 * orientation, which this project treats as load-bearing (invariant 4).
 */
async function rotate(
  job: Extract<Job, { op: 'rotate' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  const opened = new Opened(job.password, 'assembly')
  const pdfLib = await loadPdfLib()

  onPhase({ phase: 'reading' })
  const doc = await opened.load(source)
  for (const page of doc.getPages()) {
    // Twice-modulo, because JS `%` keeps the sign: a page stored at -270
    // rotated by a quarter turn would otherwise land at -180. Every value is
    // right modulo 360 and viewers render either correctly, which is exactly
    // why spec §6 pins the stored form to 0–270 rather than trusting it.
    const turned = page.getRotation().angle + job.turns * 90
    const next = ((turned % 360) + 360) % 360
    page.setRotation(pdfLib.degrees(next))
  }

  onPhase({ phase: 'writing' })
  const outputBytes = await writeAtomic(
    job.outputs[0],
    await opened.seal(await doc.save(), job.outputs[0]),
  )
  return { job, outputBytes, warnings: [] }
}

/**
 * Shrinks a PDF by re-encoding the images inside it.
 *
 * Reached only when a `convert` job's source is itself a PDF — `/compress`
 * plans exactly that shape, a job whose target equals its source format
 * (`core/actions/compress.ts`). An images-to-PDF job has image sources and
 * goes to `imageToPdf` instead.
 *
 * The warnings are the honest half. Re-encoding can find nothing to do — a
 * text-only PDF has no images, and a screenshot PDF's images are Flate-encoded
 * raw pixels this cannot rebuild — and in both cases the output is a near
 * copy of the input. Writing that silently and reporting a size change of
 * roughly zero would leave the user to guess why; the result says which of
 * the two happened.
 */
async function compressDocument(
  job: Extract<Job, { op: 'convert' }>,
  onPhase: (p: Progress) => void,
): Promise<Result> {
  const source = job.sources[0]
  const opened = new Opened(job.options.password, 'changes')
  const { compressPdf } = await loadPdfCompress()
  onPhase({ phase: 'reading' })
  const original = await opened.bytes(source)

  onPhase({ phase: 'encoding' })
  /**
   * `/compress` always supplies a quality — from the slider, or as the answer
   * the target-size search converged on. The fallback keeps a hand-built job
   * from silently re-encoding at whatever Sharp defaults to.
   *
   * Resolution defaults to 150 dpi rather than leaving it alone. Reducing it
   * is worth roughly ten times more than re-encoding: a 5.7 MB 300 dpi scan
   * reaches 1065 KB on quality alone and 111 KB with both. 150 dpi is
   * indistinguishable on screen and at upload sizes, which is what people
   * compress a scan for. `--dpi` overrides it — pass the scan's own
   * resolution to keep every pixel.
   */
  const compressed = await compressPdf(original, {
    quality: job.options.quality ?? 60,
    dpi: job.options.dpi ?? 150,
  })
  const { recompressed, skipped, fromDpi, toDpi } = compressed
  const bytes = await opened.seal(compressed.bytes, job.outputs[0])

  // `/compress` promises smaller: a copy no smaller than the source is not written.
  if (job.options.compress && bytes.length >= source.bytes) {
    throw cannotCompressMore(source.path, source.bytes, bytes.length)
  }

  onPhase({ phase: 'writing' })
  const outputBytes = await writeAtomic(job.outputs[0], bytes)

  const plural = (n: number) => (n === 1 ? '' : 's')
  const warnings: Warning[] = []
  if (recompressed === 0 && skipped === 0) {
    warnings.push({
      code: 'pdf-no-images',
      message: 'This PDF has no images to re-encode, so its size is almost unchanged.',
    })
  } else if (recompressed === 0) {
    warnings.push({
      code: 'pdf-no-images',
      message: `None of its ${skipped} image${plural(skipped)} could be re-encoded — they are not JPEG data.`,
    })
  } else if (skipped > 0) {
    warnings.push({
      code: 'pdf-images-skipped',
      message: `${recompressed} image${plural(recompressed)} recompressed, ${skipped} skipped (not JPEG).`,
    })
  }
  // Resolution is the change a user is most likely to be surprised by, so it
  // is stated whenever it happened — silently reducing what someone may need
  // for printing is exactly the kind of quiet loss this project avoids.
  if (fromDpi !== undefined && toDpi !== undefined) {
    warnings.push({
      code: 'pdf-downsampled',
      message: `Images reduced from ${fromDpi} to ${toDpi} dpi. Pass --dpi ${fromDpi} to keep them.`,
    })
  }

  return { job, outputBytes, warnings }
}

/**
 * A PDF has two levers, so the search has two dimensions.
 *
 * Quality is tried first at the default resolution. If even quality 1
 * overshoots, the resolution comes down a rung and the quality search runs
 * again. The user named a size; reaching it is what they asked for, and
 * refusing would send them to a website that would have done exactly this.
 *
 * Descending only when needed matters: most targets are met on the first rung,
 * and each extra rung is another full bisection.
 *
 * 150 dpi leads because reducing resolution is worth roughly ten times more
 * than re-encoding — a 5.7 MB 300 dpi scan reaches 1065 KB on quality alone
 * and 111 KB with both — and it is indistinguishable on screen at the sizes
 * people compress a scan for. An explicit `--dpi` leads instead, because that
 * is the user asking to keep every pixel.
 *
 * The file is read once here rather than per attempt: the search calls
 * `measure` up to eight times per rung, and re-reading a large scan each time
 * is work the user waits through for nothing.
 */
async function measurer(job: Job): Promise<Measurer | undefined> {
  if (job.op !== 'convert') return undefined
  const source = job.sources[0]
  // An image going to PDF is an embedding, not a compression: there is no
  // resolution ladder to walk, so decline rather than invent one.
  if (source.kind !== 'document') return undefined
  const { compressPdf } = await loadPdfCompress()

  // A locked PDF is measured unlocked: locking it again adds the same little to every try.
  const original = await new Opened(job.options.password, 'changes').bytes(source)

  return {
    ladder: [job.options.dpi ?? 150, 120, 96, 72].map((dpi) => ({ dpi })),
    measure: async (options) =>
      (
        await compressPdf(original, {
          quality: options.quality ?? 60,
          ...(options.dpi === undefined ? {} : { dpi: options.dpi }),
        })
      ).bytes.byteLength,
  }
}

export const pdfEngine: Engine = {
  id: 'pdf',
  measurer,
  reads: READS,
  writes: WRITES,
  ops: new Set<Job['op']>(['convert', 'merge', 'split', 'extract', 'delete', 'rotate']),
  probe,
  async run(job: Job, onPhase: (p: Progress) => void): Promise<Result> {
    switch (job.op) {
      case 'convert':
        if (job.target !== 'pdf') throw new Error('the pdf engine only converts to pdf')
        // A PDF in and a PDF out is a compression, not an embedding.
        return job.sources[0].kind === 'document'
          ? compressDocument(job, onPhase)
          : imageToPdf(job, onPhase)
      case 'merge':
        return merge(job, onPhase)
      case 'split':
        return split(job, onPhase)
      case 'extract':
        return extract(job, onPhase)
      case 'delete':
        return deletePages(job, onPhase)
      case 'rotate':
        return rotate(job, onPhase)
      default:
        throw new Error(`the pdf engine cannot ${job.op}`)
    }
  },
}
