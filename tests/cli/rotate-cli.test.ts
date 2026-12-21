import { existsSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { probeMedia } from '../../src/engines/ffmpeg.js'
import {
  makeAnimatedGif,
  makeDocx,
  makeOrientedJpeg,
  makePdf,
  makePng,
  makeTempDir,
} from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'

const run = (argv: string[]) => execute(parseArgs(argv))
const said = (r: { stdout: string[]; stderr: string[] }) => [...r.stdout, ...r.stderr].join('\n')

describe('--rotate', () => {
  it('turns an image, upright first, named for the turn', async () => {
    const dir = await makeTempDir()
    // Stored 40×80 with orientation 6: upright it is 80×40.
    const photo = await makeOrientedJpeg(dir, 'photo.jpg')
    expect((await run([photo, '--rotate', '90'])).exitCode).toBe(0)
    const meta = await sharp(join(dir, 'photo-rotated-right.jpg')).metadata()
    expect([meta.width, meta.height]).toEqual([40, 80])
  })

  it('takes --to, and goes after a crop', async () => {
    const dir = await makeTempDir()
    const png = await makePng(dir, 'a.png')
    const result = await run([png, '--crop', '16:9', '--rotate', '270', '--to', 'webp'])
    expect(result.exitCode).toBe(0)
    const meta = await sharp(join(dir, 'a-cropped-16x9-rotated-left.webp')).metadata()
    // Cropped wide, then turned: taller than wide.
    expect(meta.height ?? 0).toBeGreaterThan(meta.width ?? 0)
  })

  it('still turns a PDF’s pages, and still refuses -o for one', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'doc.pdf', 2)
    expect((await run([pdf, '--rotate', '180'])).exitCode).toBe(0)
    expect(existsSync(join(dir, 'doc-rotated.pdf'))).toBe(true)

    const named = await run([pdf, '--rotate', '90', '-o', join(dir, 'x.pdf'), '--force'])
    expect(named.exitCode).not.toBe(0)
    expect(said(named)).toMatch(/--output does not apply/)
    expect(existsSync(join(dir, 'x.pdf'))).toBe(false)
  })

  it('refuses an animation, a PDF among other files and a Word file, each with its reason', async () => {
    const dir = await makeTempDir()
    const gif = await makeAnimatedGif(dir, 'anim.gif')
    const pdf = await makePdf(dir, 'doc.pdf', 1)
    const docx = await makeDocx(dir, 'notes.docx')
    const png = await makePng(dir, 'a.png')
    const result = await run([gif, pdf, docx, png, '--rotate', '90'])
    expect(result.exitCode).toBe(1)
    expect(existsSync(join(dir, 'a-rotated-right.png'))).toBe(true)
    const text = said(result)
    expect(text).toMatch(/anim\.gif is animated/)
    expect(text).toMatch(/a PDF turns on its own/)
    expect(text).toMatch(/images, video and PDFs/)
  })

  it.skipIf(!ffmpegHere)(
    'turns a video, and refuses a sound file',
    async () => {
      const clip = await makeClip({ seconds: 1, width: 320, height: 240 })
      expect((await run([clip, '--rotate', '90'])).exitCode).toBe(0)
      const facts = await probeMedia(join(clip, '..', 'clip-rotated-right.mov'))
      expect([facts.video?.width, facts.video?.height]).toEqual([240, 320])

      const sound = await makeClip({ seconds: 1, soundOnly: true })
      const refused = await run([sound, '--rotate', '90'])
      expect(refused.exitCode).toBe(1)
      expect(said(refused)).toMatch(/only sound/)
    },
    60_000,
  )

  it.skipIf(!ffmpegHere)(
    'writes a video edit into another video format, and refuses a picture or a sound file',
    async () => {
      const clip = await makeClip({ seconds: 1, width: 320, height: 240 })
      expect((await run([clip, '--crop', '1:1', '--to', 'mp4'])).exitCode).toBe(0)
      const facts = await probeMedia(join(clip, '..', 'clip-cropped-1x1.mp4'))
      expect(facts.video?.width).toBe(facts.video?.height)

      const png = await run([clip, '--rotate', '90', '--to', 'png'])
      expect(png.exitCode).toBe(1)
      expect(said(png)).toMatch(/Cannot convert clip\.mov to PNG/)

      const mp3 = await run([clip, '--crop', '1:1', '--to', 'mp3'])
      expect(mp3.exitCode).toBe(1)
      expect(said(mp3)).toMatch(/MP3 is only sound/)
      expect(existsSync(join(clip, '..', 'clip-cropped-1x1.mp3'))).toBe(false)
    },
    60_000,
  )
})
