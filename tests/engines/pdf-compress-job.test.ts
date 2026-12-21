import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { type PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { DocumentInfo, Job } from '../../src/core/types.js'
import { pdfEngine } from '../../src/engines/pdf.js'
import { engineForJob, probe } from '../../src/engines/registry.js'
import { makePdf, makeScannedPdf, makeTempDir } from '../helpers/fixtures.js'

async function compressJob(dir: string, source: DocumentInfo, quality: number): Promise<Job> {
  return {
    op: 'convert',
    sources: [source],
    target: 'pdf',
    outputs: [join(dir, 'out.pdf')],
    options: { background: '#ffffff', keepMetadata: false, quality },
  }
}

describe('compressing a PDF through the engine', () => {
  it('routes a PDF-to-PDF job to the pdf engine, not the rasteriser', async () => {
    // pdfium also reads pdf, so this is the routing case that phase 4a's
    // engineForJob fix exists for: source AND target must both match.
    const dir = await makeTempDir()
    const source = (await probe(await makeScannedPdf(dir, 'scan.pdf'))) as DocumentInfo
    expect(engineForJob(await compressJob(dir, source, 40))?.id).toBe('pdf')
  })

  it('writes a smaller file and reports the bytes it actually wrote', async () => {
    const dir = await makeTempDir()
    const path = await makeScannedPdf(dir, 'scan.pdf', { pages: 3 })
    const source = (await probe(path)) as DocumentInfo
    const job = await compressJob(dir, source, 30)

    const result = await pdfEngine.run(job, () => {})
    const written = await stat(join(dir, 'out.pdf'))

    expect(written.size).toBeLessThan(source.bytes * 0.6)
    // outputBytes must be what is on disk, not an estimate.
    expect(result.outputBytes).toBe(written.size)
  })

  it('still produces a readable PDF with every page intact', async () => {
    const dir = await makeTempDir()
    const source = (await probe(
      await makeScannedPdf(dir, 'scan.pdf', { pages: 5 }),
    )) as DocumentInfo
    await pdfEngine.run(await compressJob(dir, source, 25), () => {})

    const { PDFiumLibrary } = await import('@hyzyla/pdfium')
    const lib = await PDFiumLibrary.init()
    const doc = await lib.loadDocument(await readFile(join(dir, 'out.pdf')))
    expect(doc.getPageCount()).toBe(5)
    doc.destroy()
    lib.destroy()
  })

  it('warns rather than lying when it could not touch anything', async () => {
    // A text-only PDF has nothing to re-encode. Writing a byte-identical
    // copy and reporting success would be a promise broken; the result has
    // to say so.
    const dir = await makeTempDir()
    const source = (await probe(await makePdf(dir, 'text.pdf', 3))) as DocumentInfo
    const result = await pdfEngine.run(await compressJob(dir, source, 30), () => {})
    expect(result.warnings.map((w) => w.code)).toContain('pdf-no-images')
    expect(result.warnings.map((w) => w.message).join(' ')).toMatch(/no images/i)
  })

  it('writes nothing for /compress when the PDF would not get smaller', async () => {
    // /compress promises smaller. A scan already at 72 dpi, asked for full
    // quality, has nothing to give: its images are kept, and the copy is no
    // smaller than the file it came from.
    const dir = await makeTempDir()
    const source = (await probe(await makeScannedPdf(dir, 'low.pdf', { dpi: 72 }))) as DocumentInfo
    const job = await compressJob(dir, source, 100)
    if (job.op !== 'convert') throw new Error('expected convert')
    job.options.compress = { dither: false }
    const error = await pdfEngine.run(job, () => {}).catch((e: unknown) => e)
    expect((error as { code?: string }).code).toBe('cannot-compress-more')
    expect(existsSync(join(dir, 'out.pdf'))).toBe(false)
  })

  it('names the reason when none of the images are a kind it can re-encode', async () => {
    const dir = await makeTempDir()
    const source = (await probe(
      await makeScannedPdf(dir, 'shot.pdf', { filter: 'png' }),
    )) as DocumentInfo
    const result = await pdfEngine.run(await compressJob(dir, source, 30), () => {})
    expect(result.warnings.map((w) => w.code)).toContain('pdf-no-images')
    // One Flate image: nothing could be re-encoded, and the message names
    // the reason rather than leaving the user to guess.
    expect(result.warnings.map((w) => w.message).join(' ')).toMatch(/not JPEG/i)
  })

  it('reports both counts when some images are re-encoded and some are not', async () => {
    // The mixed case, which the test above does NOT cover despite what its
    // name used to claim: a JPEG photo and a Flate chart in one document.
    const dir = await makeTempDir()
    const source = (await probe(
      await makeScannedPdf(dir, 'report.pdf', { filter: 'mixed' }),
    )) as DocumentInfo
    expect(source.images).toMatchObject({ compressible: 1, skipped: 1 })

    const result = await pdfEngine.run(await compressJob(dir, source, 30), () => {})
    expect(result.warnings.map((w) => w.code)).toContain('pdf-images-skipped')
    expect(result.warnings.map((w) => w.message).join(' ')).toMatch(
      /1 image recompressed, 1 skipped/i,
    )
  })
})

describe('resolution is reduced by default', () => {
  it('drops a 300 dpi scan to 150 without being asked', async () => {
    // The chosen default: most people compressing a scan want it for screen
    // or upload, where 150 dpi is indistinguishable and a third the size.
    const dir = await makeTempDir()
    const path = await makeScannedPdf(dir, 'scan.pdf', { dpi: 300, pages: 2 })
    const source = (await probe(path)) as DocumentInfo
    const result = await pdfEngine.run(await compressJob(dir, source, 60), () => {})

    const after = (await probe(join(dir, 'out.pdf'))) as DocumentInfo
    expect(after.images?.maxDpi).toBeGreaterThan(140)
    expect(after.images?.maxDpi).toBeLessThan(160)
    // And it says so, rather than silently changing what the user has.
    expect(result.warnings.map((w) => w.message).join(' ')).toMatch(/300.*150|150 dpi/i)
  })

  it('honours an explicit resolution instead of the default', async () => {
    const dir = await makeTempDir()
    const source = (await probe(
      await makeScannedPdf(dir, 'scan.pdf', { dpi: 300 }),
    )) as DocumentInfo
    const job = await compressJob(dir, source, 60)
    if (job.op !== 'convert') throw new Error('expected a convert job')
    job.options.dpi = 300 // keep what the scan already has

    await pdfEngine.run(job, () => {})
    const after = (await probe(join(dir, 'out.pdf'))) as DocumentInfo
    expect(after.images?.maxDpi).toBeGreaterThan(280)
  })

  it('says nothing about resolution when there was none to reduce', async () => {
    const dir = await makeTempDir()
    const source = (await probe(await makeScannedPdf(dir, 'low.pdf', { dpi: 72 }))) as DocumentInfo
    const result = await pdfEngine.run(await compressJob(dir, source, 60), () => {})
    expect(result.warnings.map((w) => w.message).join(' ')).not.toMatch(/dpi/i)
  })
})

describe('colour', () => {
  it("keeps a P3 photo's numbers P3, as its ICCBased space declares: matched to sRGB, they read too strong", async () => {
    const dir = await makeTempDir()
    const photo = join(dir, 'p3.jpg')
    // Noise, so the re-encode is smaller and happens.
    const noise = Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, i) => (i * 7919) % 251))
    await sharp(noise, { raw: { width: 256, height: 256, channels: 3 } })
      .withIccProfile('p3')
      .jpeg({ quality: 98 })
      .toFile(photo)
    const made = join(dir, 'p3.pdf')
    const image = await probe(photo)
    await pdfEngine.run(
      {
        op: 'convert',
        sources: [image],
        outputs: [made],
        target: 'pdf',
        options: { background: '#ffffff', keepMetadata: false },
      },
      () => {},
    )
    const source = (await probe(made)) as DocumentInfo
    await pdfEngine.run(await compressJob(dir, source, 40), () => {})

    const doc = await PDFDocument.load(await readFile(join(dir, 'out.pdf')))
    const jpegs = [...doc.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter(
        (o): o is PDFRawStream =>
          o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
      )
    expect(jpegs).toHaveLength(1)
    const jpeg = jpegs[0] as PDFRawStream
    expect(String((jpeg.dict.get(PDFName.of('ColorSpace')) as PDFArray).get(0))).toBe('/ICCBased')
    // Re-encoded (smaller), and still carrying its profile: the numbers were not converted.
    expect(jpeg.contents.byteLength).toBeLessThan((await stat(photo)).size)
    expect((await sharp(Buffer.from(jpeg.contents)).metadata()).icc).toBeDefined()
  })
})
