import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { writeAtomic } from '../core/atomic.js'
import { conversionFailed, encryptedSource } from '../core/errors.js'
import type { PageText } from '../core/transcribe/page-text.js'
import type { DocumentInfo, FormatId, Job, Progress, Result, Warning } from '../core/types.js'
import { xmlLegal } from '../core/xml.js'
import { readHead } from './head.js'
import { loadAdmZip, loadCfb, loadDocx, loadMammoth, loadWordExtractor } from './libs.js'
import { missingGlyphsWarning, type Paper, pagesPdf } from './pages-pdf.js'
import { extractPdfText } from './pdfium.js'
import type { Deps } from './system-fonts.js'
import type { Engine } from './types.js'

const execFileAsync = promisify(execFile)

const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

/**
 * A `.doc` is an OLE2 compound file — a container format also used by
 * `.xls`, `.ppt` and `.msi`, so the magic bytes alone are not enough. The
 * `WordDocument` stream is what only a legacy Word document has.
 */
async function looksLikeDoc(bytes: Buffer): Promise<boolean> {
  if (bytes.length < OLE_MAGIC.length || !bytes.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)) {
    return false
  }
  // Loaded only once the OLE magic matched: most files are not compound files.
  const cfb = await loadCfb()
  try {
    return cfb.find(cfb.parse(bytes), 'WordDocument') !== null
  } catch {
    return false
  }
}

interface DocxProbeResult {
  pages: number
}

/**
 * A `.docx` is a zip — `word/document.xml` is the entry only a
 * WordprocessingML document has (`.xlsx` has `xl/workbook.xml`, `.pptx` has
 * `ppt/presentation.xml` — the same container, different content).
 *
 * `docProps/app.xml`'s cached `<Pages>` value, when present, is read with a
 * plain regex rather than a full XML parser — the same light-touch style
 * `heic.ts` already uses for one-off values (`pixelWidth`, `hasAlpha`).
 */
async function readDocx(bytes: Buffer): Promise<DocxProbeResult | undefined> {
  const AdmZip = await loadAdmZip()
  // One try/catch around the whole read, matching `looksLikeDoc` above:
  // `adm-zip` only validates the fixed-size End Of Central Directory record
  // at construction — it defers parsing the central directory itself to the
  // first `getEntry()`/`getEntries()` call, so a zip-shaped-but-corrupted
  // file can throw from `getEntry` or `readAsText` just as easily as from
  // `new AdmZip()`.
  try {
    const zip = new AdmZip(bytes)
    if (!zip.getEntry('word/document.xml')) return undefined

    let pages = 0
    const appXml = zip.getEntry('docProps/app.xml')
    if (appXml) {
      const match = /<Pages>(\d+)<\/Pages>/.exec(zip.readAsText(appXml))
      if (match?.[1]) pages = Number(match[1])
    }
    return { pages }
  } catch {
    return undefined
  }
}

/** Every zip a docx can be starts with a local file header. */
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])

/**
 * Whether a file could be a docx or a .doc, from its first bytes. The two
 * checks below each need the whole file in memory, and probing reaches this
 * engine for every file the image, media and PDF engines decline — a 1.5 GB
 * disk image should not be read end to end to learn it is not a Word file.
 * These are exactly the two containers `readDocx` and `looksLikeDoc` accept.
 */
async function couldBeWord(path: string): Promise<boolean> {
  const head = await readHead(path, OLE_MAGIC.length)
  return (
    head.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC) ||
    head.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)
  )
}

export async function probe(path: string): Promise<DocumentInfo> {
  if (!(await couldBeWord(path))) throw new Error(`${path} is not a Word document`)
  const bytes = await readFile(path)

  const docx = await readDocx(bytes)
  if (docx) {
    return {
      kind: 'document',
      path,
      format: 'docx',
      bytes: bytes.byteLength,
      pages: docx.pages,
      encrypted: false,
    }
  }

  if (await looksLikeDoc(bytes)) {
    return {
      kind: 'document',
      path,
      format: 'doc',
      bytes: bytes.byteLength,
      // A legacy .doc's cached page count lives in the same OLE
      // SummaryInformation stream `word-extractor` would need a second full
      // parse to reach, for a number that is purely decorative in the file
      // card (spec §5) — not attempted.
      pages: 0,
      encrypted: false,
    }
  }

  // Reached only when an earlier engine hasn't already classified this file
  // with a real ForgeError (`registry.ts`'s `probe()` keeps the first one it
  // sees) — the same "defensive, expected to be shadowed" throw
  // `pdfiumEngine.probe()` uses for its own unreachable case.
  throw new Error(`${path} is not a Word document`)
}

/**
 * Where `soffice` lives when it is not on `PATH`. A Homebrew cask install
 * (`brew install --cask libreoffice`) puts `LibreOffice.app` in `/Applications`
 * without adding `soffice` to `PATH`; the Windows installer likewise puts it
 * under Program Files (64-bit, then 32-bit) without touching `PATH`. Tried in
 * order after the PATH lookup below fails.
 */
export function sofficeCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    return [
      win32.join(env.ProgramFiles ?? 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'),
      win32.join(
        env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
        'LibreOffice',
        'program',
        'soffice.exe',
      ),
    ]
  }
  return ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
}

let resolveCallCountForTests = 0

async function resolveSofficePath(): Promise<string | undefined> {
  resolveCallCountForTests++
  try {
    await execFileAsync('soffice', ['--version'], { timeout: 5000 })
    return 'soffice'
  } catch {
    // Not on PATH — fall through to the fixed install locations.
  }
  for (const candidate of sofficeCandidates(process.platform, process.env)) {
    try {
      await execFileAsync(candidate, ['--version'], { timeout: 5000 })
      return candidate
    } catch {
      // Not here — try the next one.
    }
  }
  return undefined
}

let sofficePath: Promise<string | undefined> | undefined
let forcing = false
let forcedValue: string | undefined

/**
 * Whether LibreOffice's headless CLI is available here, and where. Cached
 * for the process, the same way `heic.ts`'s `heicDecodable()` caches its own
 * one-time shell probe — "install it and try again" naturally picks this up
 * on the next run, so no invalidation logic is needed.
 */
export async function libreOfficeAvailable(): Promise<string | undefined> {
  if (forcing) return forcedValue
  sofficePath ??= resolveSofficePath()
  return sofficePath
}

/** Only for tests, which need to exercise both the available and missing paths. */
export function resetLibreOfficeCache(): void {
  sofficePath = undefined
}

/**
 * Only for tests: forces `libreOfficeAvailable()`'s answer regardless of
 * what is actually installed. Needed because `run()`'s two dispatch
 * branches (LibreOffice vs. the npm fallback) must both be covered
 * deterministically — whether this machine happens to have LibreOffice
 * installed cannot be allowed to change which branch a test exercises.
 */
export function forceLibreOfficeForTests(path: string | undefined): void {
  forcing = true
  forcedValue = path
}

/** Only for tests: undoes `forceLibreOfficeForTests`, restoring real detection. */
export function stopForcingLibreOfficeForTests(): void {
  forcing = false
}

/** Only for tests: counts real (uncached, unforced) detection attempts, to prove caching actually avoids repeat work. */
export function getResolveCallCountForTests(): number {
  return resolveCallCountForTests
}

/**
 * A sentinel paragraph meaning "force a page break here" — how a PDF's own
 * page boundaries survive into the plain-paragraph representation both
 * `layoutAsPdf` and `buildDocx` consume. `\f` (form feed) can never appear
 * in text `extractPlainText`'s own line-splitting produces, since that split
 * already breaks on newlines.
 */
export const PAGE_BREAK = '\f'

function splitParagraphs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/**
 * Plain paragraphs from any of the three formats this engine reads. The
 * per-format library differs, but the output shape is one flat list of
 * strings (with `PAGE_BREAK` sentinels for a paged source) that
 * `layoutAsPdf`/`buildDocx` can consume without knowing where it came from.
 */
export async function extractPlainText(source: DocumentInfo): Promise<string[]> {
  if (source.format === 'docx') {
    const mammoth = await loadMammoth()
    const { value } = await mammoth.extractRawText({ path: source.path })
    return splitParagraphs(value)
  }

  if (source.format === 'doc') {
    const WordExtractor = await loadWordExtractor()
    const extractor = new WordExtractor()
    const doc = await extractor.extract(source.path)
    return splitParagraphs(doc.getBody())
  }

  // source.format === 'pdf'
  const pages = await extractPdfText(await readFile(source.path))
  return pages.flatMap((text, i) =>
    i === 0 ? splitParagraphs(text) : [PAGE_BREAK, ...splitParagraphs(text)],
  )
}

/** US Letter with a 54 pt margin: the fallback's page since it was first written. */
const LETTER: Paper = { width: 612, height: 792, margin: 54 }

export interface LayoutOptions {
  /** The PDF's title: the source's name. */
  title?: string
  /** Where fonts come from: the computer's own, unless a test says otherwise. */
  fonts?: Deps
  /** Told the writing systems it had no font for, as `pagesPdf` tells them. */
  onMissing?: (scripts: string[]) => void
}

/**
 * Lays plain paragraphs out on US Letter pages with one font, one size, no
 * headings, no lists — deliberately plain (spec §3's "genuinely plain"
 * decision). The page is set by `pagesPdf`, the writer transcripts use where
 * Apple's helper is not: Noto Sans for Latin, Greek and Cyrillic, and per
 * character the computer's own font for Chinese, Japanese, Korean, Arabic,
 * Hebrew, Thai and symbols; Arabic is joined and right-to-left lines run right
 * to left. Hindi and the other scripts that must be rearranged to be read are
 * not looked for: drawn letter by letter when a font already taken has them,
 * else as boxes, as is a colour emoji. Nothing fails the document.
 */
export async function layoutAsPdf(
  paragraphs: string[],
  opts: LayoutOptions = {},
): Promise<Uint8Array> {
  const pages: PageText = [[]]
  for (const paragraph of paragraphs) {
    if (paragraph === PAGE_BREAK) pages.push([])
    else pages.at(-1)?.push({ kind: 'paragraph', text: paragraph })
  }
  return pagesPdf(pages, {
    title: opts.title ?? '',
    paper: LETTER,
    ...(opts.fonts ? { fonts: opts.fonts } : {}),
    ...(opts.onMissing ? { onMissing: opts.onMissing } : {}),
  })
}

/**
 * One docx paragraph per line, `PAGE_BREAK` sentinels becoming real page
 * breaks. A PDF's text can hold control characters, which XML cannot: they go.
 */
export async function buildDocx(paragraphs: string[]): Promise<Buffer> {
  const { Document: DocxDocument, Packer, PageBreak, Paragraph } = await loadDocx()
  const children = paragraphs.map((p) =>
    p === PAGE_BREAK ? new Paragraph({ children: [new PageBreak()] }) : new Paragraph(xmlLegal(p)),
  )
  const doc = new DocxDocument({ sections: [{ children }] })
  return Packer.toBuffer(doc)
}

const READS: ReadonlySet<FormatId> = new Set<FormatId>(['docx', 'doc', 'pdf'])
const WRITES: ReadonlySet<FormatId> = new Set<FormatId>(['docx', 'pdf'])
const OPS: ReadonlySet<Job['op']> = new Set<Job['op']>(['convert'])

const BASIC_FIDELITY_WARNING: Warning = {
  code: 'word-basic-fidelity',
  message:
    "Converted with basic formatting only — tables, images, and complex layouts weren't preserved. " +
    'Install LibreOffice for full-fidelity conversion: brew install --cask libreoffice',
}

/**
 * The fallback's warning; Homebrew is a Mac answer, so Windows is pointed at
 * the download and Linux at its package manager.
 */
export function basicFidelityWarning(platform: NodeJS.Platform = process.platform): Warning {
  if (platform === 'linux')
    return {
      code: 'word-basic-fidelity',
      message:
        "Converted with basic formatting only — tables, images, and complex layouts weren't preserved. " +
        'Install LibreOffice for full-fidelity conversion: sudo apt install libreoffice',
    }
  if (platform !== 'win32') return BASIC_FIDELITY_WARNING
  return {
    code: 'word-basic-fidelity',
    message:
      "Converted with basic formatting only — tables, images, and complex layouts weren't preserved. " +
      'Install LibreOffice from libreoffice.org for full-fidelity conversion.',
  }
}

/**
 * soffice's arguments. Without a per-invocation profile, two concurrent
 * `soffice` processes (a batch run through `runJobs`' worker pool) fight over
 * LibreOffice's shared default user profile — the second typically exits 0
 * having written nothing, which then surfaces as an ENOENT reading the output
 * rather than anything naming the real cause. `outDir` is already unique and
 * already cleaned up per call.
 *
 * The profile is a file URL. On Windows `file://C:\…` names a host `C:`, so
 * there it is built properly (`file:///C:/…`).
 */
export function sofficeArgs(
  outDir: string,
  sourcePath: string,
  target: FormatId,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const profile =
    platform === 'win32'
      ? pathToFileURL(win32.join(outDir, 'profile'), { windows: true }).href
      : `file://${outDir}/profile`
  return [
    `-env:UserInstallation=${profile}`,
    '--headless',
    '--convert-to',
    target,
    '--outdir',
    outDir,
    sourcePath,
  ]
}

/**
 * Shells out to LibreOffice's headless converter. `--convert-to` takes the
 * extension name directly — 'pdf' and 'docx' both are exactly that, so no
 * mapping from `FormatId` is needed. LibreOffice names its own output after
 * the input's basename, which is why the produced file has to be found
 * rather than assumed to already be at `job.outputs[0]`.
 */
async function runSoffice(soffice: string, sourcePath: string, target: FormatId): Promise<Buffer> {
  const outDir = await mkdtemp(join(tmpdir(), 'forge-word-'))
  try {
    await execFileAsync(soffice, sofficeArgs(outDir, sourcePath, target), { timeout: 120_000 })
    const stem = basename(sourcePath, extname(sourcePath))
    return await readFile(join(outDir, `${stem}.${target}`))
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
}

async function run(job: Job, onPhase: (p: Progress) => void): Promise<Result> {
  if (job.op !== 'convert') throw new Error(`the word engine cannot ${job.op}`)
  const source = job.sources[0]
  if (source.kind !== 'document') {
    throw new Error('the word engine can only convert a document source')
  }
  // `DocumentInfo.encrypted` is only ever true for a pdf source (docx/doc
  // probing always reports false — see probe()'s comment) — a pdf -> docx
  // job reaching this engine. Refusing with the named `encryptedSource`
  // error here matches `pdfiumEngine`'s own refusal for the same case,
  // rather than letting pdfium's load fail and surfacing a generic
  // conversion-failed with no hint about --password-stdin.
  if (source.encrypted) throw encryptedSource(source.path)

  onPhase({ phase: 'reading' })
  const soffice = await libreOfficeAvailable()

  onPhase({ phase: 'encoding' })
  const warnings: Warning[] = []
  let bytes: Uint8Array
  try {
    if (soffice !== undefined) {
      bytes = await runSoffice(soffice, source.path, job.target)
    } else {
      const paragraphs = await extractPlainText(source)
      bytes =
        job.target === 'pdf'
          ? await layoutAsPdf(paragraphs, {
              title: basename(source.path, extname(source.path)),
              onMissing: (scripts) => warnings.push(missingGlyphsWarning(scripts)),
            })
          : await buildDocx(paragraphs)
      warnings.push(basicFidelityWarning())
    }
  } catch (e) {
    // A failed soffice invocation and a failed npm-fallback parse are both
    // real conversion failures, not a signal to silently retry the other
    // path — the spec's decision (§3) is that only "not installed at all"
    // routes to the fallback, never a per-file failure.
    throw conversionFailed(source.path, e)
  }

  onPhase({ phase: 'writing' })
  const outputBytes = await writeAtomic(job.outputs[0], bytes)
  return { job, outputBytes, warnings }
}

export const wordEngine: Engine = {
  id: 'word',
  reads: READS,
  writes: WRITES,
  ops: OPS,
  probe,
  run,
}
