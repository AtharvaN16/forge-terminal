// `-o` with an extension: without --to it names the format; against --to it is
// refused (04-edit #2, 08-breaker #8). And --boost keeps a JPEG a JPEG, as the
// shell's Boost row does (04-edit #3).
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { closeExtensionServers } from '../../src/extensions/run.js'
import { fakeExtensions } from '../helpers/fake-extension.js'
import { makeJpeg, makeNoiseImage, makeTempDir, makeTransparentPng } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'
import { pinArch, pinPlatform } from '../helpers/platform.js'

pinPlatform('darwin')
pinArch('arm64')
const fake = fakeExtensions()
let home: string
beforeEach(async () => {
  home = await fake.home()
})
afterEach(async () => {
  await closeExtensionServers()
  fake.restore()
})

const forge = (...argv: string[]) => execute(parseArgs(argv))
const formatOf = async (path: string) => (await sharp(path).metadata()).format

describe('-o against --to', () => {
  it('refuses --to webp -o y.png, writing nothing', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '-t', 'webp', '-o', join(dir, 'y.png'))
    expect(out.exitCode).toBe(2)
    expect(out.stderr.join('\n')).toContain('y.png')
    expect(existsSync(join(dir, 'y.png'))).toBe(false)
  })

  it('takes an extension the format has (.jpg for JPEG, .mp4 for HEVC)', async () => {
    const dir = await makeTempDir()
    const src = await makeTransparentPng(dir, 'photo.png')
    const out = await forge(src, '-t', 'jpeg', '-o', join(dir, 'y.jpg'))
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'y.jpg'))).toBe('jpeg')
  })

  it('leaves a name with no format extension alone', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '-t', 'png', '-o', join(dir, 'y.bin'))
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'y.bin'))).toBe('png')
  })

  it('refuses an edit flag with --to png -o x.jpg', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--resize', '50%', '-t', 'png', '-o', join(dir, 'x.jpg'))
    expect(out.exitCode).toBe(2)
  })
})

describe('-o naming the format, with no --to', () => {
  it.each([
    [['--resize', '50%'], 'r.png', 'png'],
    [['--crop', '1:1'], 'c.webp', 'webp'],
    [['--trim'], 't.webp', 'webp'],
  ])('%s with -o %s writes %s', async (flags, name, format) => {
    const dir = await makeTempDir()
    const jpeg = await makeJpeg(dir, 'photo.jpg')
    // A blue block in a white frame: something for --trim to cut.
    const framed = join(dir, 'framed.jpg')
    await sharp({ create: { width: 60, height: 60, channels: 3, background: '#ffffff' } })
      .composite([{ input: jpeg, left: 10, top: 20 }])
      .jpeg()
      .toFile(framed)
    const out = await forge(
      flags.includes('--trim') ? framed : jpeg,
      ...flags,
      '-o',
      join(dir, name),
    )
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, name))).toBe(format)
  })

  it('--boost -o b.jpg writes a JPEG', async () => {
    await fake.install(home, 'boost')
    const dir = await makeTempDir()
    const src = await makeTransparentPng(dir, 'photo.png')
    const out = await forge(src, '--boost', '-o', join(dir, 'b.jpg'))
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'b.jpg'))).toBe('jpeg')
  })

  it('--remove-bg -o x.jpg is refused: a JPEG cannot carry the cut-out', async () => {
    await fake.install(home, 'remove-background')
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--remove-bg', '-o', join(dir, 'x.jpg'))
    expect(out.exitCode).not.toBe(0)
    expect(existsSync(join(dir, 'x.jpg'))).toBe(false)
  })
})

describe('--boost keeps the format, as the shell does', () => {
  it('a JPEG boosts to name-2x.jpg', async () => {
    await fake.install(home, 'boost')
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--boost', '-o', `${dir}/`)
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'photo-2x.jpg'))).toBe('jpeg')
  })

  it('a PNG stays PNG, and --to still decides', async () => {
    await fake.install(home, 'boost')
    const dir = await makeTempDir()
    const png = await makeTransparentPng(dir, 'cut.png')
    expect((await forge(png, '--boost')).exitCode).toBe(0)
    expect(await formatOf(join(dir, 'cut-2x.png'))).toBe('png')
    const jpeg = await makeJpeg(dir, 'photo.jpg')
    expect((await forge(jpeg, '--sharpen', '--to', 'webp')).exitCode).toBe(0)
    expect(await formatOf(join(dir, 'photo-sharp.webp'))).toBe('webp')
  })
})

describe('-o naming a media edit’s format', () => {
  it.skipIf(!ffmpegHere)(
    '--cut clip.mov -o x.mp4 writes an MP4, not an image refusal',
    async () => {
      const clip = await makeClip({ seconds: 2 })
      const out = await forge(clip, '--cut', '0:00-0:01', '-o', `${clip}-cut.mp4`)
      expect(out.stderr).toEqual([])
      expect(out.exitCode).toBe(0)
    },
    30_000,
  )

  it.skipIf(!ffmpegHere)(
    'compressing an AVI to -o x.avi writes an AVI, not an MP4 under an AVI name',
    async () => {
      const clip = await makeClip({ seconds: 2, ext: 'avi' })
      const out = await forge(clip, '-q', '40', '-o', `${clip}-small.avi`)
      expect(out.exitCode).toBe(0)
      const head = (await readFile(`${clip}-small.avi`)).subarray(0, 12).toString('latin1')
      expect(head.startsWith('RIFF') && head.endsWith('AVI ')).toBe(true)
    },
    30_000,
  )

  it.skipIf(!ffmpegHere)(
    'compressing a WAV to -o x.wav is refused: a WAV cannot be smaller as a WAV',
    async () => {
      const wav = await makeClip({ seconds: 1, soundOnly: true })
      const out = await forge(wav, '-q', '40', '-o', `${wav}-small.wav`)
      expect(out.exitCode).not.toBe(0)
      expect(out.stderr.join('\n')).toContain('lossless')
      expect(existsSync(`${wav}-small.wav`)).toBe(false)
    },
    30_000,
  )

  it('--resize photo.jpg -o x.mp4 is refused: no image is written as MP4', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--resize', '50%', '-o', join(dir, 'x.mp4'))
    expect(out.exitCode).toBe(2)
    expect(existsSync(join(dir, 'x.mp4'))).toBe(false)
  })
})

describe('-o naming the format for a plain conversion and a compression', () => {
  it('photo.jpg -o y.png converts to PNG', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '-o', join(dir, 'y.png'))
    expect(out.stderr).toEqual([])
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'y.png'))).toBe('png')
  })

  it('a JPEG with --max-size 100kb -o x.webp writes WebP', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--max-size', '100kb', '-o', join(dir, 'x.webp'))
    expect(out.stderr).toEqual([])
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'x.webp'))).toBe('webp')
  })

  it('a JPEG with -q 50 -o x.avif writes AVIF', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '-q', '50', '-o', join(dir, 'x.avif'))
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'x.avif'))).toBe('heif')
  })

  it('a JPEG with -q 50 -o small.jpeg still compresses, as a JPEG', async () => {
    const dir = await makeTempDir()
    const src = await makeNoiseImage(dir, 'photo.jpg', 64, 'jpeg')
    const out = await forge(src, '-q', '50', '-o', join(dir, 'small.jpeg'))
    expect(out.exitCode).toBe(0)
    expect(await formatOf(join(dir, 'small.jpeg'))).toBe('jpeg')
  })

  it('--max-size with --to webp -o x.png is still refused', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const out = await forge(src, '--max-size', '100kb', '-t', 'webp', '-o', join(dir, 'x.png'))
    expect(out.exitCode).toBe(2)
    expect(existsSync(join(dir, 'x.png'))).toBe(false)
  })

  it('a name with no format extension still needs --to', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    expect(() => parseArgs([src, '-o', join(dir, 'y.bin')])).toThrow(/target format/)
  })
})

describe('-o with a leading ~', () => {
  it('~/… is the home folder, for conversions, transcribe and watch', async () => {
    const { homedir } = await import('node:os')
    const convert = parseArgs(['photo.jpg', '-t', 'png', '-o', '~/out/y.png'])
    expect(convert).toMatchObject({ output: join(homedir(), 'out', 'y.png') })
    expect(parseArgs(['photo.jpg', '-t', 'png', '-o', '~'])).toMatchObject({ output: homedir() })
    expect(parseArgs(['transcribe', 'talk.mp4', '-o', '~/notes'])).toMatchObject({
      output: join(homedir(), 'notes'),
    })
    expect(parseArgs(['watch', 'in', '-t', 'png', '-o', '~/w'])).toMatchObject({
      output: join(homedir(), 'w'),
    })
    // Only a leading ~ means home.
    expect(parseArgs(['photo.jpg', '-t', 'png', '-o', 'a~/b'])).toMatchObject({ output: 'a~/b' })
  })
})
