import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ConvertOptions, Job, MediaFacts } from '../../src/core/types.js'
import { hasAvconvert, progressOf } from '../../src/engines/avconvert.js'
import { alphaDropped, keepsAlphaByApple, videoEngine } from '../../src/engines/media.js'
import type { EncodePlan } from '../../src/engines/media-encode.js'
import { probe } from '../../src/engines/registry.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere } from '../helpers/media.js'

const facts = (alpha: boolean): MediaFacts =>
  ({
    duration: 2,
    video: { codec: 'prores', width: 64, height: 64, fps: 24, alpha },
  }) as MediaFacts

const job = (
  target: 'mov' | 'mp4',
  options: Partial<ConvertOptions> = { compress: { dither: false } },
): Extract<Job, { op: 'convert' }> =>
  ({
    op: 'convert',
    sources: [],
    outputs: ['/x/out.mov'],
    target,
    options: { background: '#ffffff', keepMetadata: false, ...options },
  }) as unknown as Extract<Job, { op: 'convert' }>

describe('avconvert', () => {
  it('reads the share done from its progress line', () => {
    expect(progressOf('\ravconvert progress:  42.10% complete')).toBeCloseTo(0.421)
    expect(progressOf('progress:  10.00% complete\rprogress:  100.00% complete')).toBe(1)
    expect(progressOf('avconvert completed with error:0.')).toBeUndefined()
  })

  it('is used for a compress of a video with alpha into MOV, on a Mac, and nothing else', () => {
    expect(keepsAlphaByApple(job('mov'), facts(true), true)).toBe(true)
    expect(keepsAlphaByApple(job('mov'), facts(true), false)).toBe(false)
    expect(keepsAlphaByApple(job('mov'), facts(false), true)).toBe(false)
    expect(keepsAlphaByApple(job('mp4'), facts(true), true)).toBe(false)
    // A convert, a size to fit or an edit: ffmpeg, as before.
    expect(keepsAlphaByApple(job('mov', {}), facts(true), true)).toBe(false)
    expect(
      keepsAlphaByApple(
        job('mov', { compress: { dither: false }, media: { targetBytes: 1000 } }),
        facts(true),
        true,
      ),
    ).toBe(false)
  })

  it.skipIf(!ffmpegHere || !hasAvconvert())(
    'compresses a ProRes 4444 with alpha into HEVC, not H.264',
    async () => {
      const dir = await makeTempDir()
      const input = join(dir, 'master.mov')
      execFileSync('ffmpeg', [
        ...['-hide_banner', '-loglevel', 'error', '-y'],
        ...['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24', '-t', '1'],
        ...['-vf', 'format=yuva444p10le', '-c:v', 'prores_ks', '-profile:v', '4444'],
        input,
      ])
      const source = await probe(input)
      const output = join(dir, 'master-small.mov')
      await videoEngine.run(
        {
          op: 'convert',
          sources: [source],
          outputs: [output],
          target: 'mov',
          options: { background: '#ffffff', keepMetadata: false, compress: { dither: false } },
        } as Job,
        () => {},
      )
      const codec = execFileSync('ffprobe', [
        ...['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name'],
        ...['-of', 'csv=p=0', output],
      ])
        .toString()
        .trim()
      expect(codec).toBe('hevc')
    },
    60_000,
  )

  it('names the encoder that lost the alpha, and nothing when it is kept', () => {
    const plan = (args: string[], copied = false): EncodePlan => ({
      steps: [{ args }],
      duration: 1,
      copies: { video: copied, audio: false },
    })
    expect(alphaDropped(plan(['-c:v', 'libx264', '-pix_fmt', 'yuv420p']), 'mp4')).toBe('H.264')
    expect(alphaDropped(plan(['-c:v', 'hevc_videotoolbox']), 'hevc')).toBe('HEVC')
    expect(alphaDropped(plan(['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p']), 'webm')).toBe(
      undefined,
    )
    expect(alphaDropped(plan(['-c:v', 'prores_ks', '-pix_fmt', 'yuva444p10le']), 'mov')).toBe(
      undefined,
    )
    expect(alphaDropped(plan(['-c:v', 'copy'], true), 'mov')).toBe(undefined)
    expect(alphaDropped(plan(['-c:v', 'gif']), 'gif')).toBe(undefined)
    expect(alphaDropped(plan(['-vn']), 'mp3')).toBe(undefined)
  })
})
