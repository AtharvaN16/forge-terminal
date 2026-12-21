import { describe, expect, it } from 'vitest'
import type { ConvertOptions, FormatId, MediaFacts } from '../../src/core/types.js'
import { NOISE_FLOOR, noiseFloorOf, planEncode } from '../../src/engines/media-encode.js'

const screen: MediaFacts = {
  duration: 130,
  video: { codec: 'h264', width: 2940, height: 1912, fps: 60, rotation: 0, hdr: false },
  audio: { codec: 'aac', channels: 2, sampleRate: 48000 },
}
const podcast: MediaFacts = {
  duration: 3492,
  audio: { codec: 'pcm_s16le', channels: 2, sampleRate: 48000 },
}
const base: ConvertOptions = { background: '#ffffff', keepMetadata: false }

function plan(
  target: FormatId,
  options: Partial<ConvertOptions> = {},
  facts: MediaFacts = screen,
  platform: NodeJS.Platform = 'darwin',
  has?: ReadonlySet<string>,
) {
  return planEncode({
    ...(has ? { has } : {}),
    input: '/in/rec.mov',
    output: '/out/.tmp-rec.mp4',
    target,
    facts,
    options: { ...base, ...options },
    platform,
    passlog: '/tmp/passlog',
  })
}
const single = (p: ReturnType<typeof plan>) => {
  const [step] = p.steps
  if (!step || p.steps.length !== 1) throw new Error(`${p.steps.length} steps`)
  return step.args
}
const flag = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

describe('copying instead of encoding', () => {
  it('copies an H.264 MOV into an MP4: seconds, nothing lost', () => {
    const p = plan('mp4')
    expect(p.copies).toEqual({ video: true, audio: true })
    const args = single(p)
    expect(flag(args, '-c:v')).toBe('copy')
    expect(flag(args, '-c:a')).toBe('copy')
    expect(args).toContain('+faststart')
  })

  it('encodes an Xvid AVI for an MP4 or MOV: Apple decodes its stream as blocks', () => {
    const xvid: MediaFacts = {
      duration: 6000,
      video: { codec: 'mpeg4', width: 720, height: 304, fps: 23.976, rotation: 0, hdr: false },
      audio: { codec: 'mp3', channels: 2, sampleRate: 48000 },
    }
    for (const target of ['mp4', 'mov'] as const) {
      const p = plan(target, {}, xvid)
      expect(p.copies.video).toBe(false)
      expect(flag(single(p), '-c:v')).toBe('h264_videotoolbox')
    }
    // AVI and MKV keep it as it is.
    expect(plan('avi', {}, xvid).copies.video).toBe(true)
    expect(plan('mkv', {}, xvid).copies.video).toBe(true)
  })

  it('tags copied HEVC hvc1 for an MP4 or MOV: Apple refuses hev1', () => {
    const rip: MediaFacts = {
      duration: 6000,
      video: { codec: 'hevc', width: 1920, height: 800, fps: 23.976, rotation: 0, hdr: false },
      audio: { codec: 'aac', channels: 2, sampleRate: 48000 },
    }
    for (const target of ['mp4', 'mov', 'hevc'] as const) {
      const args = single(plan(target, {}, rip))
      expect(flag(args, '-c:v')).toBe('copy')
      expect(flag(args, '-tag:v')).toBe('hvc1')
    }
    // MKV has no such tag.
    expect(single(plan('mkv', {}, rip))).not.toContain('-tag:v')
  })

  it('encodes the picture out of an AVI: it has no display times, and copied B-frames play out of order', () => {
    const avi: MediaFacts = {
      duration: 6000,
      video: { codec: 'h264', width: 1280, height: 720, fps: 24, rotation: 0, hdr: false },
      audio: { codec: 'mp3', channels: 2, sampleRate: 48000 },
    }
    const out = (target: FormatId) =>
      planEncode({
        input: '/in/film.avi',
        output: '/out/.tmp-film',
        target,
        facts: avi,
        options: base,
        platform: 'darwin',
        passlog: '/tmp/passlog',
        from: 'avi',
      })
    expect(out('mp4').copies.video).toBe(false)
    // Back into an AVI, it is copied as it is.
    expect(out('avi').copies.video).toBe(true)
  })

  it('copies when cutting, seeking before the input', () => {
    const args = single(plan('mov', { media: { cut: { start: 3.2, end: 41 } } }))
    expect(flag(args, '-c:v')).toBe('copy')
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'))
    expect(flag(args, '-ss')).toBe('3.2')
    expect(flag(args, '-t')).toBe('37.8')
    // -t on the input: measured before a speed change, not after it.
    expect(args.indexOf('-t')).toBeLessThan(args.indexOf('-i'))
  })

  it('mutes by copying the picture and dropping the sound', () => {
    const args = single(plan('mov', { media: { mute: true } }))
    expect(flag(args, '-c:v')).toBe('copy')
    expect(args).toContain('-an')
  })

  it('takes the sound out without touching it when AAC goes to M4A', () => {
    const args = single(plan('m4a'))
    expect(args).toContain('-vn')
    expect(flag(args, '-c:a')).toBe('copy')
  })
})

describe('encoding', () => {
  it('uses Apple’s hardware encoder for H.264 on a Mac when something changes', () => {
    const args = single(plan('mp4', { media: { speed: 2 } }))
    expect(flag(args, '-c:v')).toBe('h264_videotoolbox')
    expect(args.join(' ')).toContain('setpts=PTS/2')
    expect(args.join(' ')).toContain('atempo=2')
  })

  it('uses x264 on Windows', () => {
    const args = single(plan('mp4', { media: { speed: 2 } }, screen, 'win32'))
    expect(flag(args, '-c:v')).toBe('libx264')
  })

  it('writes HEVC with the tag QuickTime needs', () => {
    const args = single(plan('hevc'))
    expect(flag(args, '-c:v')).toBe('hevc_videotoolbox')
    expect(flag(args, '-tag:v')).toBe('hvc1')
  })

  it('writes WebM as VP9 and Opus', () => {
    const args = single(plan('webm'))
    expect(flag(args, '-c:v')).toBe('libvpx-vp9')
    expect(flag(args, '-c:a')).toBe('libopus')
  })

  it('keeps a variable frame rate rather than averaging it', () => {
    expect(single(plan('mp4', { media: { speed: 2 } }))).toContain('passthrough')
  })

  it('tone-maps HDR for H.264, and keeps it for HEVC', () => {
    const hdr = {
      ...screen,
      video: { ...(screen.video as NonNullable<MediaFacts['video']>), hdr: true },
    }
    expect(single(plan('mp4', {}, hdr)).join(' ')).toContain('tonemap')
    expect(single(plan('hevc', {}, hdr)).join(' ')).not.toContain('tonemap')
  })

  it('makes a video’s lossless sound AAC when compressing: copied, PCM stayed most of the file', () => {
    const pcm: MediaFacts = {
      ...screen,
      audio: { codec: 'pcm_s24le', channels: 2, sampleRate: 48000, bits: 24 },
    }
    const args = single(plan('mov', { compress: { dither: false } }, pcm))
    expect(flag(args, '-c:a')).toMatch(/^aac/)
    // A plain convert into MOV still copies it.
    expect(flag(single(plan('mov', { media: { mute: false } }, pcm)), '-c:a')).toBe('copy')
  })

  it('keeps a lossless sound lossless, in its own codec, when an edit encodes it', () => {
    const alac: MediaFacts = {
      duration: 6,
      audio: { codec: 'alac', channels: 2, sampleRate: 44100, bits: 24 },
    }
    expect(flag(single(plan('m4a', { media: { speed: 2 } }, alac)), '-c:a')).toBe('alac')
    // Unless the ffmpeg here has no ALAC encoder…
    expect(
      flag(single(plan('m4a', { media: { speed: 2 } }, alac, 'darwin', new Set(['aac']))), '-c:a'),
    ).toMatch(/^aac/)
    // …or a bitrate is asked for, or it is a compress.
    expect(flag(single(plan('m4a', { media: { bitrate: 128 } }, alac)), '-c:a')).toMatch(/^aac/)
    expect(flag(single(plan('m4a', { compress: { dither: false } }, alac)), '-c:a')).toMatch(/^aac/)
  })

  it('keeps an edited ProRes MOV ProRes, its alpha too: made H.264, the transparency was lost', () => {
    const master: MediaFacts = {
      duration: 6,
      video: {
        codec: 'prores',
        width: 640,
        height: 360,
        fps: 24,
        rotation: 0,
        hdr: false,
        alpha: true,
      },
    }
    const crop = { aspect: { w: 1, h: 1 }, box: { left: 140, top: 0, width: 360, height: 360 } }
    const args = single(plan('mov', { crop }, master))
    expect(flag(args, '-c:v')).toBe('prores_ks')
    expect(flag(args, '-profile:v')).toBe('4444')
    expect(flag(args, '-pix_fmt')).toBe('yuva444p10le')
    const opaque = { ...master, video: { ...(master.video as NonNullable<MediaFacts['video']>) } }
    delete opaque.video.alpha
    expect(flag(single(plan('mov', { crop }, opaque)), '-profile:v')).toBe('hq')
    // A compress still makes it H.264: smaller is what it is for.
    expect(flag(single(plan('mov', { compress: { dither: false } }, master)), '-c:v')).not.toBe(
      'prores_ks',
    )
    // And another container still gets H.264.
    expect(flag(single(plan('mp4', { crop }, master)), '-c:v')).not.toBe('prores_ks')
  })

  it('holds a sped-up AVI to its own frame rate, not ffmpeg’s 25', () => {
    const avi: MediaFacts = {
      duration: 6,
      video: { codec: 'mpeg4', width: 640, height: 360, fps: 24, rotation: 0, hdr: false },
      audio: { codec: 'mp3', channels: 2, sampleRate: 48000 },
    }
    const args = single(plan('avi', { media: { speed: 2 } }, avi))
    expect(flag(args, '-fps_mode')).toBe('cfr')
    expect(flag(args, '-r')).toBe('24')
  })

  it('encodes a cut FLAC: copied, it kept the source STREAMINFO, and players showed its length', () => {
    const flac: MediaFacts = {
      duration: 6,
      audio: { codec: 'flac', channels: 2, sampleRate: 48000, bits: 24 },
    }
    expect(flag(single(plan('flac', { media: { cut: { start: 1, end: 3 } } }, flac)), '-c:a')).toBe(
      'flac',
    )
    // Not cut, it is still copied.
    expect(flag(single(plan('flac', { media: { mute: false } }, flac)), '-c:a')).toBe('copy')
  })

  it('keeps an HDR video HDR, as HEVC, when compressed in its own MP4 or MOV', () => {
    const hdr = {
      ...screen,
      video: { ...(screen.video as NonNullable<MediaFacts['video']>), hdr: true },
    }
    const kept = (target: FormatId) =>
      single(
        planEncode({
          input: '/in/IMG_0001.mov',
          output: '/out/.tmp',
          target,
          from: 'mov',
          facts: hdr,
          options: { ...base, compress: { dither: false } },
          platform: 'darwin',
          passlog: '/tmp/passlog',
        }),
      )
    const own = kept('mov')
    expect(own.join(' ')).not.toContain('tonemap')
    expect(flag(own, '-c:v')).toMatch(/x265|hevc/)
    expect(flag(own, '-pix_fmt')).toBe('p010le')
    // Made another format, it is that format's codec: MP4 is H.264, tone-mapped.
    expect(kept('mp4').join(' ')).toContain('tonemap')
  })

  it('makes a GIF with its own palette, 800 px wide at 15 fps, no sound', () => {
    const args = single(plan('gif', { media: { cut: { start: 12, end: 19.5 } } }))
    const graph = args.join(' ')
    expect(graph).toContain('palettegen')
    expect(graph).toContain('fps=15')
    expect(graph).toContain('scale=800:-2')
    expect(args).toContain('-an')
  })

  it('crops before it resizes, and keeps both sides even', () => {
    const args = single(
      plan('mp4', {
        crop: { aspect: { w: 1, h: 1 }, box: { left: 514, top: 0, width: 1911, height: 1911 } },
        resize: { width: 1080 },
      }),
    )
    const vf = flag(args, '-vf') ?? ''
    expect(vf.indexOf('crop=')).toBeLessThan(vf.indexOf('scale='))
    expect(vf).toContain('crop=1910:1910:514:0')
    expect(vf).toContain('scale=1080:1080')
  })
})

describe('rotate', () => {
  const vfOf = (rotate: 90 | 180 | 270, extra: Partial<ConvertOptions> = {}) => {
    const p = plan('mp4', { rotate, ...extra })
    return { p, vf: flag(single(p), '-vf') ?? '' }
  }

  it('turns right with transpose=1 and left with transpose=2', () => {
    expect(vfOf(90).vf).toBe('transpose=1')
    expect(vfOf(270).vf).toBe('transpose=2')
  })

  it('turns a half turn with both flips', () => {
    expect(vfOf(180).vf).toBe('hflip,vflip')
  })

  it('encodes, since the picture changes: nothing is copied', () => {
    const { p } = vfOf(90)
    expect(p.copies.video).toBe(false)
    expect(p.copies.audio).toBe(true)
  })

  it('turns after the crop and the resize, which are of the upright picture', () => {
    const { vf } = vfOf(90, { resize: { width: 1080 } })
    expect(vf.indexOf('scale=')).toBeLessThan(vf.indexOf('transpose='))
  })
})

describe('compress', () => {
  it('fits a size in two passes of x264 at the planned picture', () => {
    const p = plan('mov', { compress: { dither: false }, media: { targetBytes: 10_000_000 } })
    expect(p.steps).toHaveLength(2)
    const [one, two] = p.steps.map((s) => s.args)
    expect(flag(one ?? [], '-pass')).toBe('1')
    expect(flag(two ?? [], '-pass')).toBe('2')
    expect(flag(two ?? [], '-c:v')).toBe('libx264')
    expect(flag(two ?? [], '-vf')).toContain('scale=1280:832')
    expect(flag(two ?? [], '-r')).toBe('24')
    expect(p.fitted).toEqual({ width: 1280, height: 832, fps: 24 })
  })

  it('compresses by quality with x264’s constant quality', () => {
    const args = single(plan('mov', { compress: { dither: false }, quality: 60 }))
    expect(flag(args, '-c:v')).toBe('libx264')
    expect(flag(args, '-crf')).toBe('26')
  })
})

describe('surround sound (a film’s 5.1)', () => {
  const film: MediaFacts = {
    duration: 6000,
    video: { codec: 'h264', width: 1920, height: 800, fps: 24, rotation: 0, hdr: false },
    audio: { codec: 'ac3', channels: 6, sampleRate: 48000 },
  }
  const surround: MediaFacts = {
    duration: 300,
    audio: { codec: 'flac', channels: 6, sampleRate: 48000 },
  }

  it('gives each channel a stereo pair’s share of the bitrate', () => {
    const mp4 = single(plan('mp4', {}, film))
    expect(flag(mp4, '-c:a')).toBe('aac_at')
    expect(flag(mp4, '-b:a')).toBe('384k')
    expect(flag(single(plan('webm', {}, film)), '-b:a')).toBe('288k')
    expect(flag(single(plan('m4a', {}, surround)), '-b:a')).toBe('384k')
  })

  it('keeps a bitrate that was asked for, and MP3’s, which is stereo', () => {
    expect(flag(single(plan('m4a', { media: { bitrate: 160 } }, surround)), '-b:a')).toBe('160k')
    expect(flag(single(plan('mp3', {}, surround)), '-b:a')).toBe('128k')
  })

  it('lays 5.1 out as Opus takes it: a film’s 5.1(side) is refused as it is', () => {
    for (const target of ['webm', 'opus'] as const) {
      const args = single(plan(target, {}, target === 'webm' ? film : surround))
      expect(flag(args, '-c:a')).toBe('libopus')
      expect(flag(args, '-af')).toContain('aformat=channel_layouts=')
    }
    // Stereo needs nothing.
    expect(single(plan('webm', {}, screen))).not.toContain('-af')
  })
})

describe('sound', () => {
  it('encodes a WAV to MP3 at the chosen bitrate', () => {
    const args = single(plan('mp3', { media: { bitrate: 128 } }, podcast))
    expect(flag(args, '-c:a')).toBe('libmp3lame')
    expect(flag(args, '-b:a')).toBe('128k')
  })

  it('evens out loudness in two passes', () => {
    const p = plan('wav', { media: { loudness: -16 } }, podcast)
    expect(p.steps).toHaveLength(2)
    expect(p.steps[0]?.args.join(' ')).toContain('loudnorm=I=-16')
    expect(p.steps[0]?.args.join(' ')).toContain('print_format=json')
  })

  it('cleans up in three steps: the noise is measured, then the level, then it is written', () => {
    const p = plan('wav', { media: { cleanup: true, loudness: -16 } }, podcast)
    expect(p.steps.map((s) => s.measures)).toEqual(['noise', 'loudness', undefined])
    // Only the last two are the passes Working counts.
    expect(p.steps.map((s) => s.pass?.at)).toEqual([undefined, 1, 2])
    const chain = (args: string[]) => flag(args, '-af') ?? ''
    for (const step of p.steps.slice(1)) {
      const af = chain(step.args)
      expect(af.indexOf('highpass')).toBeGreaterThanOrEqual(0)
      expect(af.indexOf('highpass')).toBeLessThan(af.indexOf('afftdn'))
      expect(af.indexOf('afftdn')).toBeLessThan(af.indexOf('loudnorm'))
      expect(af).toContain(`nf=${NOISE_FLOOR}`)
    }
  })

  it('measures the noise on the part that is kept', () => {
    const p = plan('wav', { media: { cleanup: true, cut: { start: 5, end: 20 } } }, podcast)
    expect(p.steps).toHaveLength(2)
    expect(p.steps[0]?.args).toContain('-ss')
    expect(flag(p.steps[0]?.args ?? [], '-t')).toBe('15')
  })

  it('cleans up a video’s sound and copies its picture', () => {
    const p = plan('mov', { media: { cleanup: true, loudness: -16 } })
    expect(p.copies).toEqual({ video: true, audio: false })
    expect(flag(p.steps[2]?.args ?? [], '-c:v')).toBe('copy')
    expect(flag(p.steps[2]?.args ?? [], '-c:a')).not.toBe('copy')
  })

  it('fits a size by arithmetic: one pass at the bitrate that lands', () => {
    const p = plan(
      'm4a',
      { compress: { dither: false }, media: { targetBytes: 50_000_000 } },
      podcast,
    )
    const args = single(p)
    const kbps = Number.parseInt(flag(args, '-b:a') ?? '0', 10)
    expect((kbps * 1000 * podcast.duration) / 8).toBeLessThanOrEqual(50_000_000)
    expect(kbps).toBeGreaterThan(100)
  })
})

describe('the output’s length', () => {
  it('is the cut, at the speed', () => {
    expect(plan('mp4', { media: { cut: { start: 3.2, end: 41 }, speed: 2 } }).duration).toBeCloseTo(
      18.9,
    )
  })
  it('is the whole file by default', () => {
    expect(plan('mp4').duration).toBe(130)
  })
})

describe('review fixes', () => {
  it('fits WebM to a size at a bitrate, in two passes', () => {
    const p = plan('webm', { compress: { dither: false }, media: { targetBytes: 10_000_000 } })
    expect(p.steps).toHaveLength(2)
    const two = p.steps[1]?.args ?? []
    expect(flag(two, '-c:v')).toBe('libvpx-vp9')
    expect(flag(two, '-b:v')).toMatch(/^\d+k$/)
  })

  it('writes a GIF into WebM as yuva420p, never the gbrap ffmpeg 9 picks', () => {
    const gif: MediaFacts = {
      duration: 1,
      video: { codec: 'gif', width: 32, height: 16, fps: 10, rotation: 0, hdr: false },
    }
    expect(flag(single(plan('webm', {}, gif)), '-pix_fmt')).toBe('yuva420p')
    expect(single(plan('webm'))).not.toContain('-pix_fmt')
  })

  it('keeps a transparent video transparent in WebM: left to choose, ffmpeg dropped the alpha', () => {
    const prores: MediaFacts = {
      duration: 1,
      video: {
        codec: 'prores',
        width: 32,
        height: 16,
        fps: 25,
        rotation: 0,
        hdr: false,
        alpha: true,
      },
    }
    expect(flag(single(plan('webm', {}, prores)), '-pix_fmt')).toBe('yuva420p')
  })

  it('compresses WebM by quality: the quality moves the constant quality', () => {
    const low = single(plan('webm', { compress: { dither: false }, quality: 10 }))
    const high = single(plan('webm', { compress: { dither: false }, quality: 90 }))
    expect(flag(low, '-crf')).not.toBe(flag(high, '-crf'))
  })

  it('keeps the sample rate when evening out loudness (loudnorm would make it 192 kHz)', () => {
    const p = plan('wav', { media: { loudness: -16 } }, podcast)
    expect(flag(p.steps[1]?.args ?? [], '-ar')).toBe('48000')
  })

  it('writes Vorbis back into an OGG', () => {
    const ogg: MediaFacts = {
      duration: 10,
      audio: { codec: 'vorbis', channels: 2, sampleRate: 44100 },
    }
    expect(flag(single(plan('ogg', { media: { cut: { start: 1, end: 5 } } }, ogg)), '-c:a')).toBe(
      'copy',
    )
    expect(flag(plan('ogg', { media: { loudness: -16 } }, ogg).steps[1]?.args ?? [], '-c:a')).toBe(
      'libvorbis',
    )
  })

  it('never makes a video bigger when resizing (a width over its own is its own)', () => {
    const args = single(plan('mp4', { resize: { width: 4000 } }))
    expect(flag(args, '-vf')).toContain('scale=2940:1912')
  })
})

describe('what this ffmpeg has', () => {
  const lean = new Set([
    'libx264',
    'aac',
    'libmp3lame',
    'libopus',
    'libvpx-vp9',
    'h264_videotoolbox',
    'hevc_videotoolbox',
  ])
  it('skips tone-mapping without zscale', () => {
    const hdr = {
      ...screen,
      video: { ...(screen.video as NonNullable<MediaFacts['video']>), hdr: true },
    }
    expect(single(plan('mp4', {}, hdr, 'darwin', lean)).join(' ')).not.toContain('zscale')
  })

  it('uses ffmpeg’s own AAC without Apple’s', () => {
    expect(flag(single(plan('mp4', { media: { speed: 2 } }, screen, 'darwin', lean)), '-c:a')).toBe(
      'aac',
    )
  })

  it('writes an OGG with ffmpeg’s own Vorbis without libvorbis (Homebrew’s ffmpeg)', () => {
    const ogg: MediaFacts = {
      duration: 10,
      audio: { codec: 'vorbis', channels: 1, sampleRate: 44100 },
    }
    const args = single(plan('ogg', { media: { speed: 2 } }, ogg, 'darwin', lean))
    expect(flag(args, '-c:a')).toBe('vorbis')
    // Experimental, and stereo only: a mono file is written as two channels.
    expect(flag(args, '-strict')).toBe('-2')
    expect(flag(args, '-ac')).toBe('2')
  })

  it('fits HEVC with Apple’s encoder when there is no x265', () => {
    const p = plan('hevc', { media: { targetBytes: 10_000_000 } }, screen, 'darwin', lean)
    const args = p.steps.at(-1)?.args ?? []
    expect(flag(args, '-c:v')).toBe('hevc_videotoolbox')
    expect(flag(args, '-b:v')).toMatch(/k$/)
  })
})

describe('extracting the sound of a video', () => {
  it.each([
    ['aac', 'm4a'],
    ['mp3', 'mp3'],
    ['opus', 'opus'],
  ] as const)('copies %s out as it is into %s', (codec, target) => {
    const facts: MediaFacts = { ...screen, audio: { codec, channels: 2, sampleRate: 48000 } }
    const p = plan(target, {}, facts)
    expect(p.copies.audio).toBe(true)
    expect(flag(single(p), '-c:a')).toBe('copy')
    expect(single(p)).toContain('-vn')
  })
})

describe('where the noise floor is set', () => {
  const report = (trough: string) => `[Parsed_astats_1 @ 0x1] RMS trough dB: ${trough}\n`
  it('sits 8 dB above the quietest stretch', () => {
    expect(noiseFloorOf(report('-57.377666'))).toBe(-49)
    expect(noiseFloorOf(report('-37.269087'))).toBe(-30)
  })
  it('never goes below -70 or above -30 (afftdn works within them)', () => {
    expect(noiseFloorOf(report('-90'))).toBe(-70)
    expect(noiseFloorOf(report('-12'))).toBe(-30)
  })
  it('falls back to afftdn’s own -50 when there is no quiet stretch to read', () => {
    expect(noiseFloorOf(report('-inf'))).toBe(-50)
    expect(noiseFloorOf('nothing here')).toBe(-50)
  })
})

describe('sound above 48 kHz (QA 03 #2) and its bit depth (QA 03 #10)', () => {
  const hires = (sampleRate: number, bits = 24): MediaFacts => ({
    duration: 10,
    audio: { codec: 'pcm_s24le', channels: 2, sampleRate, bits },
  })
  const video96: MediaFacts = {
    ...screen,
    audio: { codec: 'flac', channels: 2, sampleRate: 96000, bits: 24 },
  }

  it('resamples to 48 kHz for Apple’s AAC, which takes nothing higher', () => {
    for (const rate of [96000, 88200, 64000]) {
      const args = single(plan('m4a', {}, hires(rate)))
      expect(flag(args, '-c:a')).toBe('aac_at')
      expect(flag(args, '-ar')).toBe('48000')
    }
    const mp4 = single(plan('mp4', {}, video96))
    expect(flag(mp4, '-c:a')).toBe('aac_at')
    expect(flag(mp4, '-ar')).toBe('48000')
  })

  it('caps ffmpeg’s own AAC (Windows, Linux) at 48 kHz too', () => {
    const args = single(plan('m4a', {}, hires(96000), 'linux'))
    expect(flag(args, '-c:a')).toBe('aac')
    expect(flag(args, '-ar')).toBe('48000')
    const win = single(plan('mp4', {}, video96, 'win32'))
    expect(flag(win, '-ar')).toBe('48000')
  })

  it('leaves a rate AAC takes as it is', () => {
    const args = single(plan('m4a', {}, hires(44100)))
    expect(args).not.toContain('-ar')
  })

  it('keeps 24 bits in a WAV or AIFF from a 24-bit source', () => {
    const wav = plan('wav', { media: { loudness: -16 } }, hires(96000))
    expect(flag(wav.steps[1]?.args ?? [], '-c:a')).toBe('pcm_s24le')
    // Nothing to change: copied, all 24 bits.
    expect(flag(single(plan('wav', {}, hires(96000))), '-c:a')).toBe('copy')
    const aiff = single(plan('aiff', { media: { speed: 2 } }, hires(96000)))
    expect(flag(aiff, '-c:a')).toBe('pcm_s24be')
    const flacSrc: MediaFacts = {
      duration: 3,
      audio: { codec: 'flac', channels: 2, sampleRate: 96000, bits: 24 },
    }
    expect(flag(single(plan('wav', {}, flacSrc)), '-c:a')).toBe('pcm_s24le')
  })

  it('writes 16 bits from a 16-bit or lossy source', () => {
    const even = plan('wav', { media: { loudness: -16 } }, podcast)
    expect(flag(even.steps[1]?.args ?? [], '-c:a')).toBe('pcm_s16le')
    const lossy: MediaFacts = {
      duration: 3,
      audio: { codec: 'mp3', channels: 2, sampleRate: 44100 },
    }
    expect(flag(single(plan('wav', {}, lossy)), '-c:a')).toBe('pcm_s16le')
    expect(flag(single(plan('aiff', {}, lossy)), '-c:a')).toBe('pcm_s16be')
  })
})
