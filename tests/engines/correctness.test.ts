// tests/engines/correctness.test.ts

import { execFileSync } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { ConvertOptions, FormatId, Job } from '../../src/core/types.js'
import { imageEngine } from '../../src/engines/image.js'
import { probe } from '../../src/engines/registry.js'
import {
  makeMultipageTiff,
  makeOrientedJpeg,
  makeTempDir,
  makeTransparentPng,
  pixelAt,
} from '../helpers/fixtures.js'

async function job(
  input: string,
  target: FormatId,
  output: string,
  options: Partial<ConvertOptions> = {},
): Promise<Job> {
  return {
    op: 'convert',
    sources: [await probe(input)],
    outputs: [output],
    target,
    options: { background: '#ffffff', keepMetadata: false, ...options },
  }
}

describe('exif orientation', () => {
  it('rotates a 40x80 orientation-6 jpeg to 80x40, instead of leaving it sideways', async () => {
    const dir = await makeTempDir()
    const input = await makeOrientedJpeg(dir, 'rot.jpg', 6)
    const out = join(dir, 'rot.png')

    await imageEngine.run(await job(input, 'png', out), () => {})

    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(80)
    expect(meta.height).toBe(40)
  })

  it('leaves an unrotated image alone', async () => {
    const dir = await makeTempDir()
    const input = await makeOrientedJpeg(dir, 'plain.jpg', 1)
    const out = join(dir, 'plain.png')

    await imageEngine.run(await job(input, 'png', out), () => {})

    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(40)
    expect(meta.height).toBe(80)
  })
})

describe('alpha flattening', () => {
  it('turns transparency white when converting to jpeg, not black', async () => {
    const dir = await makeTempDir()
    const input = await makeTransparentPng(dir, 't.png')
    const out = join(dir, 't.jpg')

    await imageEngine.run(await job(input, 'jpeg', out), () => {})

    const [r, g, b] = await pixelAt(out, 0, 0)
    expect(r).toBeGreaterThan(250)
    expect(g).toBeGreaterThan(250)
    expect(b).toBeGreaterThan(250)
  })

  it('honours a custom background colour', async () => {
    const dir = await makeTempDir()
    const input = await makeTransparentPng(dir, 't.png')
    const out = join(dir, 't-black.jpg')

    await imageEngine.run(await job(input, 'jpeg', out, { background: '#000000' }), () => {})

    const [r, g, b] = await pixelAt(out, 0, 0)
    expect(r).toBeLessThan(5)
    expect(g).toBeLessThan(5)
    expect(b).toBeLessThan(5)
  })

  it('preserves transparency when the target can carry it', async () => {
    const dir = await makeTempDir()
    const input = await makeTransparentPng(dir, 't.png')
    const out = join(dir, 't.webp')

    await imageEngine.run(await job(input, 'webp', out), () => {})

    expect((await sharp(out).metadata()).hasAlpha).toBe(true)
  })
})

/** An 8x8 picture of one colour, its numbers in `profile`'s space. */
async function solid(dir: string, name: string, profile: string): Promise<string> {
  const path = join(dir, name)
  await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 30, g: 160, b: 90 } },
  })
    .withIccProfile(profile)
    .toFile(path)
  return path
}

/** The colour a file shows, matched to sRGB through its own profile. */
async function shown(path: string): Promise<number[]> {
  return [...(await sharp(path).toColourspace('srgb').raw().toBuffer()).subarray(0, 3)]
}

function near(a: number[], b: number[], by: number): void {
  for (let k = 0; k < 3; k++) expect(Math.abs((a[k] ?? 0) - (b[k] ?? 0))).toBeLessThanOrEqual(by)
}

describe('colour profiles', () => {
  it.skipIf(process.platform !== 'darwin')(
    'matches a CMYK picture to sRGB: kept, its print profile made the RGB too saturated',
    async () => {
      const dir = await makeTempDir()
      const input = await solid(
        dir,
        'print.jpg',
        '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc',
      )
      // As Preview shows it: ColorSync's match, black point compensated
      // (engines/decoded.ts), which libvips's own is not.
      const preview = join(dir, 'preview.png')
      execFileSync('/usr/bin/sips', [
        ...['-s', 'format', 'png', '--matchTo'],
        '/System/Library/ColorSync/Profiles/sRGB Profile.icc',
        ...[input, '--out', preview],
      ])
      for (const target of ['jpeg', 'png', 'webp'] as const) {
        const out = join(dir, `print.${target}`)
        await imageEngine.run(await job(input, target, out), () => {})
        near(await shown(out), await shown(preview), 3)
      }
    },
  )

  it('matches a P3 picture to sRGB for a GIF, which holds no profile', async () => {
    const dir = await makeTempDir()
    const input = await solid(dir, 'p3.png', 'p3')
    const out = join(dir, 'p3.gif')
    await imageEngine.run(await job(input, 'gif', out), () => {})
    near(await shown(out), await shown(input), 3)
  })

  it('keeps a P3 picture P3 where the target holds the profile', async () => {
    const dir = await makeTempDir()
    const input = await solid(dir, 'p3.png', 'p3')
    const out = join(dir, 'p3.webp')
    await imageEngine.run(await job(input, 'webp', out), () => {})
    expect((await sharp(out).metadata()).icc).toBeDefined()
    near(await shown(out), await shown(input), 3)
  })
})

describe('16 bits a channel', () => {
  it('keeps a 16-bit PNG 16-bit in a PNG or TIFF: both are lossless', async () => {
    const dir = await makeTempDir()
    const input = join(dir, 'deep.png')
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } })
      .toColourspace('rgb16')
      .png()
      .toFile(input)
    for (const target of ['png', 'tiff'] as const) {
      const out = join(dir, `deep-out.${target}`)
      await imageEngine.run(await job(input, target, out), () => {})
      expect((await sharp(out).metadata()).depth).toBe('ushort')
    }
    const jpeg = join(dir, 'deep-out.jpg')
    await imageEngine.run(await job(input, 'jpeg', jpeg), () => {})
    expect((await sharp(jpeg).metadata()).depth).toBe('uchar')
  })
})

describe('soft edges into GIF', () => {
  it('blends an edge half there or more onto the background, and drops the rest', async () => {
    const dir = await makeTempDir()
    const input = join(dir, 'edge.png')
    // Four pixels: solid red, red at 75%, red at 25%, nothing.
    const px = Buffer.from([255, 0, 0, 255, 255, 0, 0, 191, 255, 0, 0, 64, 0, 0, 0, 0])
    await sharp(px, { raw: { width: 4, height: 1, channels: 4 } })
      .png()
      .toFile(input)
    const out = join(dir, 'edge.gif')
    await imageEngine.run(await job(input, 'gif', out, { background: '#0000ff' }), () => {})
    const got = await sharp(out).ensureAlpha().raw().toBuffer()
    const at = (i: number) => [...got.subarray(i * 4, i * 4 + 4)]
    expect(at(0)).toEqual([255, 0, 0, 255])
    // 75% red on blue, made solid.
    const [r, g, b, a] = at(1) as [number, number, number, number]
    expect(a).toBe(255)
    expect(Math.abs(r - 191)).toBeLessThanOrEqual(3)
    expect(g).toBeLessThanOrEqual(3)
    expect(Math.abs(b - 64)).toBeLessThanOrEqual(3)
    expect(at(2)[3]).toBe(0)
    expect(at(3)[3]).toBe(0)
  })
})

describe('PNG size', () => {
  /** A smooth ramp, the kind row filtering shrinks most. */
  const ramp = (width: number, height: number) => {
    const data = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 3
        data[i] = Math.round((x * 255) / width)
        data[i + 1] = Math.round((y * 255) / height)
        data[i + 2] = 128
      }
    }
    return sharp(data, { raw: { width, height, channels: 3 } })
  }

  it('writes a gradient filtered, far smaller than unfiltered, with the same pixels', async () => {
    const dir = await makeTempDir()
    const input = join(dir, 'ramp.tif')
    await ramp(400, 300).tiff({ compression: 'deflate' }).toFile(input)
    const out = join(dir, 'ramp.png')
    await imageEngine.run(await job(input, 'png', out), () => {})
    const unfiltered = await ramp(400, 300).png({ compressionLevel: 9 }).toBuffer()
    expect((await stat(out)).size).toBeLessThan(unfiltered.length / 2)
    const a = await sharp(out).raw().toBuffer()
    const b = await ramp(400, 300).raw().toBuffer()
    expect(a.equals(b)).toBe(true)
  })

  it('is never bigger than unfiltered, as flat art is', async () => {
    const dir = await makeTempDir()
    const input = join(dir, 'flat.tif')
    const flat = () =>
      sharp({ create: { width: 400, height: 300, channels: 3, background: '#f4f4f4' } }).composite(
        Array.from({ length: 12 }, (_, i) => ({
          input: {
            create: { width: 300, height: 10, channels: 3 as const, background: '#3478f6' },
          },
          left: 20 + i * 5,
          top: 10 + i * 22,
        })),
      )
    await flat().tiff({ compression: 'deflate' }).toFile(input)
    const out = join(dir, 'flat.png')
    await imageEngine.run(await job(input, 'png', out), () => {})
    const unfiltered = await sharp(await flat().png().toBuffer())
      .png({ compressionLevel: 9 })
      .toBuffer()
    expect((await stat(out)).size).toBeLessThanOrEqual(unfiltered.length)
  })
})

describe('a TIFF of several pages', () => {
  it('keeps every page in a TIFF, and warns of pages, not frames, for a one-picture format', async () => {
    const dir = await makeTempDir()
    const input = await makeMultipageTiff(dir, 'scan.tif', 3)
    const tiff = join(dir, 'scan-out.tif')
    const kept = await imageEngine.run(await job(input, 'tiff', tiff), () => {})
    expect((await sharp(tiff).metadata()).pages).toBe(3)
    expect(kept.warnings).toEqual([])

    for (const target of ['png', 'gif'] as const) {
      const out = join(dir, `scan-out.${target}`)
      const one = await imageEngine.run(await job(input, target, out), () => {})
      expect((await sharp(out).metadata()).pages ?? 1).toBe(1)
      expect(one.warnings.map((w) => w.code)).toEqual(['pages-dropped'])
      expect(one.warnings[0]?.message).toMatch(/3 pages/)
    }
  })
})
