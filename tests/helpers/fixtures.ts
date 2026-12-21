import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import AdmZip from 'adm-zip'
import { Document, Packer, Paragraph } from 'docx'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import sharp from 'sharp'

const run = promisify(execFile)

export async function makeTempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'forge-test-'))
}

export async function makePng(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c86432' } })
    .png()
    .toFile(path)
  return path
}

/** A lossless TIFF: the one image /compress has nothing to offer for. */
export async function makeTiff(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c86432' } })
    .tiff({ compression: 'deflate' })
    .toFile(path)
  return path
}

export async function makeTransparentPng(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toFile(path)
  return path
}

export async function makeJpeg(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await sharp({ create: { width: 40, height: 20, channels: 3, background: '#336699' } })
    .jpeg()
    .toFile(path)
  return path
}

/** Orientation 6 means "rotate 90° clockwise on display" — the classic phone-photo case. */
export async function makeOrientedJpeg(
  dir: string,
  name: string,
  orientation = 6,
): Promise<string> {
  const path = join(dir, name)
  const buffer = await sharp({
    create: { width: 40, height: 80, channels: 3, background: '#0000ff' },
  })
    .jpeg()
    .toBuffer()
  await sharp(buffer).withMetadata({ orientation }).jpeg().toFile(path)
  return path
}

/**
 * A photo-like oriented JPEG: a gradient plus noise, not a solid colour.
 *
 * `makeOrientedJpeg`'s flat background is fine for checking pixel
 * dimensions, but useless for checking output *size* — a solid colour
 * compresses smaller as PNG than as JPEG at fixture scale, exactly backwards
 * from what a real photo does, so it can't tell a lossless re-encode apart
 * from a lossy one by size. This gives PNG-vs-JPEG size the same shape a
 * real rotated photo has.
 */
export async function makeNoisyOrientedJpeg(
  dir: string,
  name: string,
  orientation = 6,
  width = 240,
  height = 180,
): Promise<string> {
  const path = join(dir, name)
  const buffer = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      const noise = Math.floor(Math.random() * 40)
      buffer[i] = (x * 255) / width + noise
      buffer[i + 1] = (y * 255) / height + noise
      buffer[i + 2] = ((x + y) * 255) / (width + height) + noise
    }
  }
  await sharp(buffer, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 85, mozjpeg: true })
    .withMetadata({ orientation })
    .toFile(path)
  return path
}

/**
 * Sharp only treats raw input as multi-page when pageHeight sits inside the raw
 * options — the other three plausible spellings silently produce one tall frame.
 */
/** A TIFF of `pages` pages, 8x8, each a different grey: a scanned document's shape. */
export async function makeMultipageTiff(dir: string, name: string, pages = 3): Promise<string> {
  const path = join(dir, name)
  const w = 8
  const h = 8
  const strip = Buffer.concat(
    Array.from({ length: pages }, (_, i) => Buffer.alloc(w * h * 3, 40 * (i + 1))),
  )
  await sharp(strip, { raw: { width: w, height: h * pages, channels: 3, pageHeight: h } })
    .tiff()
    .toFile(path)
  return path
}

export async function makeAnimatedGif(dir: string, name: string, frames = 3): Promise<string> {
  const path = join(dir, name)
  const w = 8
  const h = 8
  const strip = Buffer.concat(
    Array.from({ length: frames }, (_, i) => Buffer.alloc(w * h * 3, 40 * (i + 1))),
  )
  await sharp(strip, { raw: { width: w, height: h * frames, channels: 3, pageHeight: h } })
    .gif()
    .toFile(path)
  return path
}

/** Bytes no format starts with, and not text either: damaged, not merely unsupported. */
export async function makeCorruptFile(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, Buffer.from('00133790fe8001029c5aa5c3', 'hex'))
  return path
}

export async function makeAvif(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await sharp({ create: { width: 24, height: 24, channels: 3, background: '#22aa55' } })
    .avif()
    .toFile(path)
  return path
}

/**
 * Sharp cannot encode HEIC, so the only way to get a genuine HEVC fixture is
 * macOS's built-in sips. Returns null elsewhere so tests can skip cleanly.
 */
export async function makeHeic(dir: string, name: string): Promise<string | null> {
  const source = await makePng(dir, `${name}.source.png`)
  const path = join(dir, name)
  try {
    await run('sips', ['-s', 'format', 'heic', source, '--out', path])
    return path
  } catch {
    return null
  }
}

/**
 * A HEIC whose container is genuinely identifiable but whose payload is not:
 * a real `makeHeic` file, truncated to just past its `ftyp` box. `ftyp`'s own
 * size is its first big-endian uint32, so the cut point is computed from the
 * real file rather than guessed — sips still reports pixel dimensions of 0
 * (or fails outright) for what remains, but `looksLikeHeic`'s content sniff,
 * which only reads the box itself, still recognises it. Returns null exactly
 * where `makeHeic` does: when `sips` is unavailable to build the source HEIC.
 */
export async function makeCorruptHeic(dir: string, name: string): Promise<string | null> {
  const real = await makeHeic(dir, `${name}.source.heic`)
  if (!real) return null
  const bytes = await readFile(real)
  const ftypBoxSize = bytes.readUInt32BE(0)
  const path = join(dir, name)
  await writeFile(path, bytes.subarray(0, ftypBoxSize + 8))
  return path
}

/**
 * A minimal, valid .docx — built by the `docx` package, never a committed binary.
 *
 * `docx`'s `AppProperties` writer emits a bare
 * `<Properties xmlns="..."/>` with no children — it has no layout engine, so
 * it never computes a page count. Only Word or LibreOffice populates
 * `docProps/app.xml`'s `<Pages>` value, on save, from real pagination. That
 * value is patched in here after packing so this fixture still exercises
 * `word.ts`'s "read whatever cached value is present" path the way a
 * document that has actually been opened and saved in Word would.
 */
export async function makeDocx(
  dir: string,
  name: string,
  paragraphs: string[] = ['Hello from Forge.'],
): Promise<string> {
  const doc = new Document({ sections: [{ children: paragraphs.map((p) => new Paragraph(p)) }] })
  const path = join(dir, name)
  const zip = new AdmZip(await Packer.toBuffer(doc))
  zip.updateFile(
    'docProps/app.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        '<Pages>1</Pages></Properties>',
    ),
  )
  await writeFile(path, zip.toBuffer())
  return path
}

/**
 * A genuine legacy-binary .doc, produced by macOS's built-in `textutil` —
 * the same "shell out to a system tool rather than commit a binary" move
 * `makeHeic` already makes for HEIC. Returns null where `textutil` is
 * unavailable so tests can skip cleanly.
 */
export async function makeDoc(
  dir: string,
  name: string,
  text = 'Hello from Forge.',
): Promise<string | null> {
  const source = join(dir, `${name}.source.txt`)
  await writeFile(source, text)
  const path = join(dir, name)
  try {
    await run('textutil', ['-convert', 'doc', '-output', path, source])
    return path
  } catch {
    return null
  }
}

/**
 * A zip shaped like OOXML but without `word/document.xml` — the shape a
 * `.xlsx` or `.pptx` would have. Used to prove docx detection is content-based
 * (invariant 3), not "any zip with this extension."
 */
export async function makeNonDocxZip(dir: string, name: string): Promise<string> {
  const zip = new AdmZip()
  zip.addFile('not-a-word-document.txt', Buffer.from('nope'))
  const path = join(dir, name)
  zip.writeZip(path)
  return path
}

/**
 * A zip whose End Of Central Directory record is intact — so `new AdmZip()`
 * itself succeeds, since that scan only reads the fixed 22-byte EOCD — but
 * whose "entries on this disk" count has been inflated far past what the
 * buffer can actually hold. `adm-zip` defers parsing the central directory
 * to the first `getEntry()`/`getEntries()` call, which is where this then
 * throws (`ADM-ZIP: Number of disk entries is too large`): the failure mode
 * `readDocx()`'s single try/catch around construction-through-entry-access
 * has to survive, that a try/catch around construction alone would miss.
 */
export async function makeZipWithCorruptCentralDirectory(
  dir: string,
  name: string,
): Promise<string> {
  const zip = new AdmZip()
  zip.addFile('word/document.xml', Buffer.from('<w:document/>'))
  const buffer = zip.toBuffer()
  // No zip comment, so the 22-byte EOCD record is the file's last 22 bytes.
  // Byte offset 8 within it is the little-endian uint16 "number of entries
  // on this disk" (`ENDSUB`) that adm-zip's lazy `readEntries()` checks
  // against the buffer's real size.
  const eocdOffset = buffer.length - 22
  const corrupted = Buffer.from(buffer)
  corrupted.writeUInt16LE(0xffff, eocdOffset + 8)
  const path = join(dir, name)
  await writeFile(path, corrupted)
  return path
}

export async function pixelAt(
  path: string,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
  const offset = (y * info.width + x) * info.channels
  return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0]
}

/**
 * A solid-colour fixture cannot detect quantisation — every pixel already
 * shares one colour. This builds a genuine gradient so a lossy re-encode that
 * collapses the palette is visible in a before/after colour count.
 */
export async function makeGradientPng(dir: string, name: string, size = 128): Promise<string> {
  const path = join(dir, name)
  const buffer = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 3
      buffer[i] = (x * 2) % 256
      buffer[i + 1] = (y * 2) % 256
      buffer[i + 2] = ((x + y) * 3) % 256
    }
  }
  await sharp(buffer, { raw: { width: size, height: size, channels: 3 } })
    .png()
    .toFile(path)
  return path
}

/**
 * Noise, which no encoder can make small or fast: a fixture for work that
 * must still be running after a moment (an AVIF encode, a size search).
 */
export async function makeNoiseImage(
  dir: string,
  name: string,
  size: number,
  format: 'png' | 'jpeg' = 'png',
): Promise<string> {
  const path = join(dir, name)
  const image = sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
  await (format === 'png' ? image.png() : image.jpeg({ quality: 95 })).toFile(path)
  return path
}

export async function countColours(path: string): Promise<number> {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
  const colours = new Set<number>()
  for (let i = 0; i < data.length; i += info.channels) {
    colours.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0))
  }
  return colours.size
}

/** A plain N-page A4 document. 24 pages builds in about 14 ms. */
export async function makePdf(dir: string, name: string, pages = 3): Promise<string> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) doc.addPage([595, 842])
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

export async function pdfPageCount(path: string): Promise<number> {
  const doc = await PDFDocument.load(await readFile(path), { ignoreEncryption: true })
  return doc.getPageCount()
}

/** A PDF with real, extractable text on each page — unlike `makePdf`'s blank pages. */
export async function makeTextPdf(
  dir: string,
  name: string,
  pagesOfText: string[],
): Promise<string> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const text of pagesOfText) {
    const page = doc.addPage([595, 842])
    page.drawText(text, { x: 50, y: 780, size: 14, font })
  }
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/**
 * A digital report, as a word processor saves one: a title, a heading, a
 * paragraph over two lines, a table of three columns and a bulleted list, all
 * real text. `scan` adds a second page that is a picture, its only text a
 * page number stamped on it.
 */
export async function makeReportPdf(
  dir: string,
  name: string,
  opts: { scan?: boolean } = {},
): Promise<string> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const page = doc.addPage([595, 842])
  const text = (t: string, x: number, y: number, size: number, f = font) =>
    page.drawText(t, { x, y, size, font: f })
  text('Quarterly Field Report', 50, 780, 24, bold)
  text('Water levels', 50, 740, 16, bold)
  text('The river rose this spring, well above the line of the', 50, 715, 11)
  text('last ten years, and stayed there until June.', 50, 701, 11)
  const rows = [
    ['Item', 'Qty', 'Price'],
    ['Elbow joint', '8', '£50.40'],
    ['Solder', '1', '£1.15'],
    ['Labour', '3', '£135.00'],
  ]
  rows.forEach((row, i) => {
    row.forEach((cell, k) => {
      text(cell, [50, 250, 400][k] ?? 50, 660 - i * 16, 11)
    })
  })
  text('Contact the office:', 50, 580, 11)
  text('• By phone', 50, 562, 11)
  text('• By post', 50, 548, 11)
  if (opts.scan) {
    const picture = doc.addPage([595, 842])
    const png = await sharp({
      create: { width: 60, height: 80, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer()
    picture.drawImage(await doc.embedPng(png), { x: 0, y: 0, width: 595, height: 842 })
    // A scanner's stamp: real text, on a page that is still a picture.
    picture.drawText('Page 2', { x: 280, y: 20, size: 9, font })
  }
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/** Page `n` of a marked document is `MARK_BASE + mark` points wide. */
const MARK_BASE = 600

/**
 * A document whose pages are individually identifiable.
 *
 * Each page gets a distinct width, because that is what survives `copyPages`
 * and reads back through pdf-lib's public API. Drawn text does not: the
 * content stream comes back empty through every accessor pdf-lib exposes,
 * which would make an order assertion pass without testing anything.
 *
 * Merge and split need this: a page-count assertion still passes when an
 * operation silently reorders pages, and order is the whole point of merge.
 */
export async function makeMarkedPdf(dir: string, name: string, marks: number[]): Promise<string> {
  const doc = await PDFDocument.create()
  for (const mark of marks) doc.addPage([MARK_BASE + mark, 842])
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/** The marks `makeMarkedPdf` wrote, read back in page order. */
export async function pdfPageMarks(path: string): Promise<number[]> {
  const doc = await PDFDocument.load(await readFile(path), { ignoreEncryption: true })
  return doc.getPages().map((p) => Math.round(p.getSize().width) - MARK_BASE)
}

/**
 * A file that starts with the `%PDF-` magic bytes Sharp and pdf-lib both use
 * to notice "this claims to be a PDF", but whose body neither can parse:
 * Sharp doesn't decode PDFs as an image at all, and pdf-lib's xref/trailer
 * parser throws on the garbage that follows. Distinct from `makeCorruptFile`,
 * which writes bytes that don't even look like any recognised format — this
 * exercises the case where content-based probing gets partway to "this looks
 * like a PDF" and then fails to decode it.
 */
export async function makeCorruptPdf(dir: string, name: string): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, '%PDF-1.4\nthis is not a valid PDF body.\n%%EOF')
  return path
}

/** A one-page PDF filled with an asymmetric colour, for channel-order checks. */
export async function makeColouredPdf(
  dir: string,
  name: string,
  c: { r: number; g: number; b: number },
): Promise<string> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 200])
  page.drawRectangle({
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    color: rgb(c.r / 255, c.g / 255, c.b / 255),
  })
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/**
 * A page where only the bottom-left quarter is painted; the rest is left
 * genuinely unpainted, not merely white. Renders (with `transparent: true`)
 * as real transparency there, so sampling far from the painted corner tests
 * what a *background* option actually did, not the page's own content — a
 * fully-painted fixture can't distinguish "flattened onto the requested
 * colour" from "the library's opaque-white default happened to match".
 */
export async function makePartiallyPaintedPdf(
  dir: string,
  name: string,
  c: { r: number; g: number; b: number },
): Promise<string> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 200])
  page.drawRectangle({
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    color: rgb(c.r / 255, c.g / 255, c.b / 255),
  })
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/**
 * A PDF shaped like a scan: one photographic image per page.
 *
 * The image is noise, not a flat colour, so it behaves like a photograph
 * under re-encoding. A flat fill compresses to almost nothing at every
 * quality, which would make a compression test pass without compressing
 * anything — the same trap as a fixture whose page labels are all empty.
 *
 * `filter` chooses how the image is stored: `'jpeg'` embeds as /DCTDecode,
 * which Sharp can decode straight out of the PDF, and `'png'` embeds as
 * /FlateDecode, which it cannot. Real scans are the former.
 */
export async function makeScannedPdf(
  dir: string,
  name: string,
  opts: { pages?: number; filter?: 'jpeg' | 'png' | 'mixed'; dpi?: number } = {},
): Promise<string> {
  const { pages = 3, filter = 'jpeg', dpi } = opts
  // `dpi` sizes the image to cover an A4 page at that resolution, which is
  // what a scanner produces: 300 dpi across 595pt is 2480px. Without it the
  // image is a fixed small size, which is all most tests need.
  const w = dpi === undefined ? 600 : Math.round((595 / 72) * dpi)
  const h = dpi === undefined ? 450 : Math.round((842 / 72) * dpi)
  const raw = Buffer.alloc(w * h * 3)
  // Deterministic pseudo-noise: a fixed seed keeps fixture bytes stable
  // across runs, so a size assertion is not racing the random number
  // generator.
  let seed = 12_345
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    raw[i] = seed % 256
  }
  const image = () => sharp(raw, { raw: { width: w, height: h, channels: 3 } })
  const doc = await PDFDocument.create()

  // 'mixed' puts one of each in the same document — the realistic shape of a
  // report with a scanned photo and an exported chart, and the only way to
  // exercise "some recompressed, some skipped".
  const asJpeg = async () => doc.embedJpg(await image().jpeg({ quality: 95 }).toBuffer())
  const asPng = async () => doc.embedPng(await image().png().toBuffer())
  const embedded =
    filter === 'png'
      ? [await asPng()]
      : filter === 'mixed'
        ? [await asJpeg(), await asPng()]
        : [await asJpeg()]

  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842])
    for (const [n, e] of embedded.entries()) {
      // A dpi-sized image covers the whole page, the way a scan does, so the
      // effective resolution it is drawn at matches what was asked for.
      if (dpi === undefined) page.drawImage(e, { x: 40, y: 300 - n * 120, width: 515, height: 386 })
      else page.drawImage(e, { x: 0, y: 0, width: 595, height: 842 })
    }
  }
  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

/**
 * A one-page PDF whose only font is Type3: glyphs drawn by content-stream
 * procedures rather than an embedded font program, the way TeX bitmap fonts
 * and some report generators ship text. Every letter is the same filled
 * square. A ToUnicode CMap is what makes the text extractable, as it is in
 * real Type3 PDFs.
 *
 * Hand-assembled because pdf-lib cannot write a Type3 font. `text` must be
 * uppercase A-Z and spaces.
 */
export async function makeType3Pdf(dir: string, name: string, text: string): Promise<string> {
  if (!/^[A-Z ]+$/.test(text)) throw new Error('makeType3Pdf draws only A-Z and spaces')
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
  const stream = (body: string) =>
    `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`
  const cmap = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CMapName /ForgeType3 def',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    '1 beginbfrange <20> <5A> <0020> endbfrange',
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n')
  const widths = Array.from({ length: 0x5a - 0x20 + 1 }, (_, i) => (i === 0 ? 500 : 1000)).join(' ')
  const procs = ['/space 6 0 R', ...letters.map((l) => `/${l} 7 0 R`)].join(' ')
  const differences = `[32 /space 65 ${letters.map((l) => `/${l}`).join(' ')}]`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream(`BT /F1 24 Tf 72 700 Td (${text}) Tj ET`),
    `<< /Type /Font /Subtype /Type3 /FontBBox [0 0 750 750] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << ${procs} >> /Encoding << /Type /Encoding /Differences ${differences} >> /FirstChar 32 /LastChar 90 /Widths [${widths}] /Resources << >> /ToUnicode 8 0 R >>`,
    stream('500 0 d0'),
    stream('1000 0 0 0 750 750 d1 0 0 750 750 re f'),
    stream(cmap),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  const path = join(dir, name)
  await writeFile(path, Buffer.from(pdf, 'latin1'))
  return path
}
