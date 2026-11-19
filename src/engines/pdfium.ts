import { readFile, rm } from 'node:fs/promises'
import type { PDFiumDocument, PDFiumLibrary } from '@hyzyla/pdfium'
import { writeAtomic } from '../core/atomic.js'
import { encryptedSource } from '../core/errors.js'
import type { FormatId, Job, Progress, Result, SourceInfo } from '../core/types.js'
import { encode } from './image.js'
import { loadPdfium, loadSharp } from './libs.js'
import type { Engine } from './types.js'

const READS: ReadonlySet<FormatId> = new Set<FormatId>(['pdf'])
const WRITES: ReadonlySet<FormatId> = new Set<FormatId>(['jpeg', 'png'])
const OPS: ReadonlySet<Job['op']> = new Set<Job['op']>(['convert'])

// PDFiumLibrary.init() compiles the wasm module. It costs real time and there
// is no reason to pay it per file, so it is memoised for the process. The
// promise itself is cached, not the resolved value, so two concurrent callers
// share one initialisation rather than racing two. The library module itself
// loads on the same first call (libs.ts), so a command that never opens a PDF
// never reads the wasm.
let library: Promise<PDFiumLibrary> | undefined
function getLibrary(): Promise<PDFiumLibrary> {
  library ??= loadPdfium().then((pdfium) => pdfium.PDFiumLibrary.init())
  return library
}

/**
 * Open a PDF for reading.
 *
 * `password` is for ENCRYPTED SOURCES ONLY — PDFium can read a locked document
 * but cannot write one, so there is no unlock feature here (ruling R7). The
 * value must never be logged, returned, or attached to an error (invariant 8).
 */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFiumDocument> {
  const lib = await getLibrary()
  return await lib.loadDocument(bytes, password)
}

/**
 * Whether `password` opens this encrypted PDF. The one check both front ends
 * make before planning a rasterisation: the CLI after its prompt or
 * --password-stdin, the shell after its password field.
 *
 * Any failure to open counts as a wrong password, and whatever pdfium threw
 * is dropped rather than passed on: invariant 8 — the attempt must not
 * surface. The document is freed at once; it only existed to check.
 */
export async function unlocks(path: string, password: string): Promise<boolean> {
  let doc: PDFiumDocument
  try {
    doc = await openPdf(await readFile(path), password)
  } catch {
    return false
  }
  doc.destroy()
  return true
}

/**
 * The text of every page, in page order, one string per page, with pdfium's
 * own `\r\n` line breaks (word.ts's `splitParagraphs` already splits on them).
 *
 * Replaces pdf-parse, which cost 83 MB installed and loaded Skia through
 * pdf.js's canvas binding (spec §4.1). Measured against it on the §4.1
 * fixture set, pdfium was as good or better on every one.
 *
 * Unlocked documents only: word.ts refuses an encrypted source before this
 * is reached, and a locked one rejects here instead of reading as blank.
 * A fresh `getPage` per index, as in `run` below: a `PDFiumPage` is not
 * reused.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string[]> {
  const doc = await openPdf(bytes)
  try {
    const pages: string[] = []
    for (let i = 0; i < doc.getPageCount(); i++) pages.push(doc.getPage(i).getText())
    return pages
  } finally {
    doc.destroy()
  }
}

export const pdfiumEngine: Engine = {
  id: 'pdfium',
  reads: READS,
  writes: WRITES,
  ops: OPS,
  probe(): Promise<SourceInfo> {
    // engines/pdf.ts already classifies PDFs by content and is registered
    // first, so this is never reached. It throws rather than returning a
    // wrong answer if the registration order is ever changed.
    throw new Error('pdfium does not probe; engines/pdf.ts classifies PDFs')
  },
  /**
   * Rasterises the selected pages of a PDF to JPEG or PNG, one output file
   * per page.
   *
   * `job.options.pages` is 0-based, ascending and already deduped by
   * whatever built the job (`core/pages.ts`'s `normalisePages`) — this loop
   * writes `outputs[i]` from `pages[i]` verbatim and never sorts or dedupes.
   * Phase 3's worst defect was exactly that shape: the engine reordering
   * while the output naming did not, so a requested page silently became a
   * different one on disk.
   *
   * A fresh `doc.getPage(index)` is taken for every render rather than
   * reused: a `PDFiumPage` is single-use, and calling `.render()` twice on
   * the same page object corrupts the wasm heap (`RuntimeError: table index
   * is out of bounds`) instead of raising a catchable error.
   */
  async run(job: Job, onPhase: (p: Progress) => void): Promise<Result> {
    if (job.op !== 'convert') throw new Error(`pdfium cannot ${job.op}`)
    const source = job.sources[0]
    if (source.kind !== 'document') {
      throw new Error('the pdfium engine can only rasterise a document source')
    }
    // The refusal lives here, below every caller, rather than in the CLI's
    // `buildRasterJob` alone: the shell reaches this engine through
    // `convertAction.plan()` + `runJobs` with no password step of its own
    // (spec §8 gives it no password field), so a guard in the CLI leaves the
    // shell showing pdfium's opaque load failure flattened into a generic
    // `conversion-failed`. Thrown as a `ForgeError`, which `runJobs` passes
    // through untouched (`isForgeError` in `core/run.ts`), so both front ends
    // get the wording that actually names `--password-stdin`.
    if (source.encrypted && job.options.password === undefined) {
      throw encryptedSource(source.path)
    }
    const dpi = job.options.dpi ?? 150
    // No `pages` means "convert this PDF" — read as every page. `outputs`
    // promises at least one file ([string, ...string[]]); defaulting to an
    // empty selection would report success while writing nothing.
    const pages = job.options.pages ?? Array.from({ length: source.pages }, (_, i) => i)
    // A programmer error, not a user error: whatever built this job promised
    // one output per page and didn't keep that promise. Throwing here rather
    // than truncating to the shorter length is what stops `job.outputs[i]`
    // from silently reading past the end of a too-short array.
    if (pages.length !== job.outputs.length) {
      throw new Error(`pdfium was given ${pages.length} pages but ${job.outputs.length} outputs`)
    }
    // Also a caller bug: `doc.getPage(99)` on a 3-page document does not
    // throw, it hands back an empty page whose render produces an empty
    // bitmap — the user would see Sharp's opaque "Input Buffer is empty"
    // instead of anything that names what actually went wrong. `source`
    // already carries the real page count, so check before opening the doc.
    for (const index of pages) {
      if (index < 0 || index >= source.pages) {
        throw new Error(
          `pdfium was asked for page ${index}, but ${source.path} has ${source.pages} pages`,
        )
      }
    }
    // `job.options.keepMetadata` is accepted by the job shape but never
    // consulted here, the same way `engines/pdf.ts`'s `imageToPdf` documents
    // for its own unused options: a rendered bitmap is a fresh raster off
    // the vector page, not a decode of a file carrying its own EXIF/ICC
    // data, so there is nothing for "keep metadata" to act on.

    const sharp = await loadSharp()
    const doc = await openPdf(await readFile(source.path), job.options.password)
    try {
      const written: string[] = []
      let outputBytes = 0
      try {
        for (const [i, index] of pages.entries()) {
          // render({ render: 'bitmap' }) returns RGBA, not BGRA — measured by
          // spiking the library: a page painted R=51 G=102 B=229 produces
          // first pixel [51,102,230,255]. bitmap.data is handed to Sharp's
          // raw input unswapped; swapping the channels yields a visibly
          // wrong image that still passes every width/height assertion.
          //
          // `transparent: true` is required, not cosmetic: pdfium's default
          // is `transparent: false`, which pre-fills the bitmap with opaque
          // white before painting anything, so `flatten()` below would be a
          // no-op and `--background` would silently do nothing. With real
          // transparency in the bitmap, flattening onto `job.options.background`
          // applies to both JPEG (which cannot carry alpha at all) and PNG
          // (which could, but a scanned page's unpainted area reads as paper,
          // not a transparent cut-out — so both targets get the same paper
          // colour rather than PNG alone defaulting to see-through).
          const bitmap = await doc
            .getPage(index)
            .render({ scale: dpi / 72, render: 'bitmap', transparent: true })
          // Sharp accepts a Uint8Array directly and the library already
          // slices its own copy off the wasm heap, so wrapping it in
          // `Buffer.from` here would be a second, needless full-page copy —
          // ~140 MB at 600 dpi for nothing.
          const image = sharp(bitmap.data, {
            raw: { width: bitmap.width, height: bitmap.height, channels: 4 },
          }).flatten({ background: job.options.background })
          const bytes = await encode(image, job.target, job.options.quality).toBuffer()

          // The arity guard above proves this index is in range, but
          // TypeScript can't carry that fact through a runtime-computed
          // index into a `[string, ...string[]]` tuple — under
          // `noUncheckedIndexedAccess` a non-literal index still widens to
          // `string | undefined`. The cast is what the guard buys back.
          const out = job.outputs[i] as string
          outputBytes += await writeAtomic(out, bytes)
          written.push(out)
          onPhase({ phase: 'page', done: i + 1, total: pages.length })
        }
      } catch (e) {
        // Invariant 6, extended for this phase: a multi-output job is
        // all-or-nothing. A rasterisation that fails at page 200 of 248
        // must not leave the first 199 behind — the same rule split() and
        // extract()'s separate mode already apply in engines/pdf.ts.
        await Promise.all(written.map((p) => rm(p, { force: true })))
        throw e
      }
      return { job, outputBytes, warnings: [] }
    } finally {
      // Frees the wasm document. Skipping it leaks the page buffers.
      doc.destroy()
    }
  },
}
