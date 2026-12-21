import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp, { type Sharp } from 'sharp'
import { describe, expect, it } from 'vitest'
import type { DocumentInfo, ImageInfo, Job } from '../../src/core/types.js'
import { pdfEngine } from '../../src/engines/pdf.js'
import { probe } from '../../src/engines/registry.js'
import {
  makeAnimatedGif,
  makeAvif,
  makeJpeg,
  makeMultipageTiff,
  makeNoisyOrientedJpeg,
  makeOrientedJpeg,
  makePdf,
  makePng,
  makeTempDir,
} from '../helpers/fixtures.js'
import { makeDng } from '../helpers/raw.js'

async function image(path: string): Promise<ImageInfo> {
  const info = await probe(path)
  if (info.kind !== 'image') throw new Error('expected an image')
  return info
}

async function doc(path: string): Promise<DocumentInfo> {
  const info = await probe(path)
  if (info.kind !== 'document') throw new Error('expected a document')
  return info
}

const options = { background: '#ffffff', keepMetadata: false }

describe.skipIf(process.platform !== 'darwin')('a HEIC or camera RAW to PDF (B3)', () => {
  it('makes a one-page PDF sized to the photo', async () => {
    const heic = join(process.cwd(), 'tests', 'fixtures', 'heic', 'small.heic')
    for (const path of [heic, await makeDng(await makeTempDir(), 'shot.dng')]) {
      const dir = await makeTempDir()
      const info = await image(path)
      const out = join(dir, 'a.pdf')
      await pdfEngine.run(
        { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
        () => {},
      )
      const doc = await PDFDocument.load(await readFile(out))
      expect(doc.getPageCount()).toBe(1)
      const { width, height } = doc.getPage(0).getSize()
      expect([Math.round(width), Math.round(height)]).toEqual([info.width, info.height])
    }
  })

  it('merges a HEIC with a JPEG, a page each', async () => {
    const dir = await makeTempDir()
    const heic = await image(join(process.cwd(), 'tests', 'fixtures', 'heic', 'small.heic'))
    const jpeg = await image(await makeJpeg(dir, 'a.jpg'))
    const out = join(dir, 'both.pdf')
    await pdfEngine.run({ op: 'merge', sources: [heic, jpeg], outputs: [out] }, () => {})
    expect((await PDFDocument.load(await readFile(out))).getPageCount()).toBe(2)
  })
})

describe('images to PDF', () => {
  it('makes a one-page PDF sized to the image', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'a.jpg')
    const out = join(dir, 'a.pdf')
    const info = await image(src)
    const job: Job = {
      op: 'convert',
      sources: [info],
      outputs: [out],
      target: 'pdf',
      options,
    }

    await pdfEngine.run(job, () => {})

    const doc = await PDFDocument.load(await readFile(out))
    expect(doc.getPageCount()).toBe(1)
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(info.width)
    expect(Math.round(height)).toBe(info.height)
  })

  it('embeds a PNG', async () => {
    const dir = await makeTempDir()
    const src = await makePng(dir, 'a.png')
    const out = join(dir, 'a.pdf')
    const info = await image(src)
    await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )
    const doc = await PDFDocument.load(await readFile(out))
    expect(doc.getPageCount()).toBe(1)
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(info.width)
    expect(Math.round(height)).toBe(info.height)
  })

  it('decodes a format pdf-lib cannot embed directly', async () => {
    const dir = await makeTempDir()
    const src = await makeAvif(dir, 'a.avif')
    const out = join(dir, 'a.pdf')
    const info = await image(src)
    await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )
    const doc = await PDFDocument.load(await readFile(out))
    expect(doc.getPageCount()).toBe(1)
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(info.width)
    expect(Math.round(height)).toBe(info.height)
  })
})

/** The colour space of each picture in a PDF: a device space's name, or `ICCBased N` with the profile's channels. */
async function pictureSpaces(path: string): Promise<string[]> {
  const doc = await PDFDocument.load(await readFile(path))
  const spaces: string[] = []
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue
    const cs = obj.dict.get(PDFName.of('ColorSpace'))
    if (cs instanceof PDFArray) {
      const profile = doc.context.lookup(cs.get(1)) as PDFRawStream
      spaces.push(`${cs.get(0)} ${profile.dict.get(PDFName.of('N'))}`)
    } else spaces.push(String(cs))
  }
  return spaces
}

describe('colour profiles', () => {
  async function toPdf(src: string, out: string) {
    await pdfEngine.run(
      { op: 'convert', sources: [await image(src)], outputs: [out], target: 'pdf', options },
      () => {},
    )
  }
  const solid = (profile: string) =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 30, g: 160, b: 90 } },
    }).withIccProfile(profile)

  it("carries a P3 picture's profile: as plain DeviceRGB its colours read as sRGB, faded", async () => {
    const dir = await makeTempDir()
    for (const [name, write] of [
      ['p3.jpg', (p: Sharp) => p.jpeg()],
      ['p3.png', (p: Sharp) => p.png()],
      ['p3.tif', (p: Sharp) => p.tiff()],
    ] as const) {
      const src = join(dir, name)
      await write(solid('p3')).toFile(src)
      const out = join(dir, `${name}.pdf`)
      await toPdf(src, out)
      expect(await pictureSpaces(out)).toEqual(['/ICCBased 3'])
    }
  })

  it.skipIf(process.platform !== 'darwin')(
    "carries a CMYK JPEG's profile, as the viewers otherwise each guess",
    async () => {
      const dir = await makeTempDir()
      const src = join(dir, 'print.jpg')
      await solid('/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc').jpeg().toFile(src)
      const out = join(dir, 'print.pdf')
      await toPdf(src, out)
      expect(await pictureSpaces(out)).toEqual(['/ICCBased 4'])
    },
  )

  it('leaves a picture with no profile in DeviceRGB', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'plain.jpg')
    const out = join(dir, 'plain.pdf')
    await toPdf(src, out)
    expect(await pictureSpaces(out)).toEqual(['/DeviceRGB'])
  })
})

describe('a TIFF of several pages', () => {
  it('makes a PDF page of every page, not of the first alone', async () => {
    const dir = await makeTempDir()
    const src = await makeMultipageTiff(dir, 'scan.tif', 3)
    const out = join(dir, 'scan.pdf')
    const result = await pdfEngine.run(
      { op: 'convert', sources: [await image(src)], outputs: [out], target: 'pdf', options },
      () => {},
    )
    expect((await PDFDocument.load(await readFile(out))).getPageCount()).toBe(3)
    expect(result.warnings).toEqual([])
  })
})

describe('exif orientation (invariant 4)', () => {
  it('rotates a 40x80 orientation-6 jpeg into an 80x40 page, instead of embedding it sideways', async () => {
    const dir = await makeTempDir()
    const src = await makeOrientedJpeg(dir, 'rot.jpg', 6)
    const out = join(dir, 'rot.pdf')
    const info = await image(src)
    // The probe reports the upright size (stored 40x80, orientation 6).
    expect([info.width, info.height]).toEqual([80, 40])

    await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )

    const doc = await PDFDocument.load(await readFile(out))
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(80)
    expect(Math.round(height)).toBe(40)
  })

  it('embeds an orientation-1 jpeg untouched, at its stored size', async () => {
    const dir = await makeTempDir()
    const src = await makeOrientedJpeg(dir, 'plain.jpg', 1)
    const out = join(dir, 'plain.pdf')
    const info = await image(src)

    await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )

    const doc = await PDFDocument.load(await readFile(out))
    const { width, height } = doc.getPage(0).getSize()
    expect(Math.round(width)).toBe(40)
    expect(Math.round(height)).toBe(80)
  })

  /**
   * `makeOrientedJpeg`'s flat-colour fixture proves the rotation happens but
   * can't prove the re-encode format is sane — a solid colour compresses
   * smaller as PNG than as JPEG at fixture scale, backwards from a real
   * photo. `makeNoisyOrientedJpeg` gives real entropy: measured on this
   * fixture's dimensions, a PNG re-encode ran 7-9x the source size, while
   * the JPEG82 path this engine uses came in *under* the source. 3x is
   * generous headroom above the JPEG path and nowhere near the PNG one, so
   * this fails loudly if a PNG re-encode is ever reintroduced for JPEG.
   */
  it('re-encodes a rotated jpeg-origin source back to jpeg, not a PNG-sized blowup', async () => {
    const dir = await makeTempDir()
    const src = await makeNoisyOrientedJpeg(dir, 'photo.jpg', 6)
    const out = join(dir, 'photo.pdf')
    const info = await image(src)
    const sourceBytes = (await stat(src)).size

    await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )

    const doc = await PDFDocument.load(await readFile(out))
    const { width, height } = doc.getPage(0).getSize()
    // Rotation still happened — the size assertion below can't pass by
    // quietly skipping it and embedding the source untouched instead.
    expect(Math.round(width)).toBe(info.width)
    expect(Math.round(height)).toBe(info.height)

    const outBytes = (await stat(out)).size
    expect(outBytes).toBeLessThan(sourceBytes * 3)
    expect(outBytes).toBeGreaterThan(sourceBytes * 0.2)
  })
})

describe('animation (spec rule 4)', () => {
  it('warns and keeps only the first frame when the source animates', async () => {
    const dir = await makeTempDir()
    const src = await makeAnimatedGif(dir, 'anim.gif', 3)
    const out = join(dir, 'anim.pdf')
    const info = await image(src)
    expect(info.frames).toBe(3)

    const result = await pdfEngine.run(
      { op: 'convert', sources: [info], outputs: [out], target: 'pdf', options },
      () => {},
    )

    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'animation-flattened',
        message: expect.stringContaining('3 frames'),
      }),
    ])
    const doc = await PDFDocument.load(await readFile(out))
    expect(doc.getPageCount()).toBe(1)
  })

  it('never warns for a still image', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'still.jpg')
    const out = join(dir, 'still.pdf')
    const result = await pdfEngine.run(
      { op: 'convert', sources: [await image(src)], outputs: [out], target: 'pdf', options },
      () => {},
    )
    expect(result.warnings).toEqual([])
  })
})

describe('document sources', () => {
  /**
   * A test was deleted here, deliberately.
   *
   * It asserted that a lone PDF source with a PDF target was refused
   * ("cannot embed a document source"). That was correct while such a job
   * meant nothing. It now means compression — `compressDocument` in
   * `engines/pdf.ts` — so the refusal would be wrong.
   *
   * It could not simply be rewritten to mix a PDF among images either:
   * `Job`'s convert variant carries `sources: [SourceInfo]`, exactly one
   * source, so there is no second slot to put a document in. The guard in
   * `imageToPdf` is therefore unreachable and is kept only as a defensive
   * throw, which is why nothing here tests it.
   */
  it('compresses a lone PDF source instead of refusing it', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'a.pdf')
    const out = join(dir, 'b.pdf')
    const job: Job = {
      op: 'convert',
      sources: [await doc(src)],
      outputs: [out],
      target: 'pdf',
      options,
    }

    const result = await pdfEngine.run(job, () => {})
    // A text-only PDF has nothing to re-encode, and the result says so
    // rather than reporting a silent near-copy as a success.
    expect(result.warnings.map((w) => w.code)).toContain('pdf-no-images')
  })
})
