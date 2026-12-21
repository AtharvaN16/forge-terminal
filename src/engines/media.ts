import { randomBytes } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  holdTemp,
  prepareOutputDir,
  releaseTemp,
  renameAtomic,
  tempBeside,
} from '../core/atomic.js'
import {
  cannotCompressMore,
  conversionFailed,
  corruptSource,
  cutKeepsNothing,
  type ForgeError,
  ffmpegMissing,
  isForgeError,
  noSoundToEdit,
  sourceChanged,
  targetUnreachable,
} from '../core/errors.js'
import { FORMATS } from '../core/formats.js'
import { timeOf } from '../core/timecode.js'
import type {
  FormatId,
  Job,
  MediaFacts,
  MediaInfo,
  Progress,
  Result,
  SourceInfo,
  Warning,
} from '../core/types.js'
import { formatBytes } from '../core/units.js'
import { displayName } from '../utils/display-path.js'
import { hasAvconvert, hevcWithAlpha } from './avconvert.js'
import {
  type Ffmpeg,
  findFfmpeg,
  keyframeAtOrBefore,
  knownFfmpeg,
  probeMedia,
  runFfmpeg,
} from './ffmpeg.js'
import { readHead } from './head.js'
import {
  type EncodePlan,
  LOUDNORM_MEASURED,
  NOISE_FLOOR,
  noiseFloorOf,
  planEncode,
} from './media-encode.js'
import { mediaFloor } from './media-size.js'
import { type MediaFormat, SNIFF_BYTES, sniffMedia } from './media-sniff.js'
import type { Engine } from './types.js'

/**
 * Video and sound, through ffmpeg (video spec). Two engines over one core so
 * `targetsFor` stays capability-driven (invariant 2): the video engine reads
 * videos and writes video and sound formats; the sound engine reads and
 * writes sound formats only. Both are routed only for `convert`: compress,
 * Trim, Mute, Resize and Crop are all conversions with options, as for images.
 */

const VIDEO_READS: FormatId[] = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'gif']
const VIDEO_WRITES: FormatId[] = [
  'mp4',
  'mov',
  'hevc',
  'webm',
  'mkv',
  'avi',
  'gif',
  'mp3',
  'm4a',
  'wav',
]
const SOUND_READS: FormatId[] = ['mp3', 'm4a', 'wav', 'aiff', 'flac', 'opus', 'ogg']
const SOUND_WRITES: FormatId[] = ['mp3', 'm4a', 'opus', 'flac', 'aiff', 'wav']

function head(path: string): Promise<Buffer> {
  return readHead(path, SNIFF_BYTES)
}

/** A sound file carried in an ISO box with no picture in it reads as M4A. */
function formatOf(sniffed: MediaFormat, facts: MediaFacts | undefined): FormatId {
  if (facts && !facts.video && (sniffed === 'mp4' || sniffed === 'mov')) return 'm4a'
  return sniffed
}

/**
 * Probes by content (invariant 3). Declines anything that is not `want` from
 * its first bytes, cheaply, so a picture never pays for ffprobe and a video
 * never falls through to the PDF engine's whole-file read.
 */
async function probeAs(path: string, want: 'video' | 'sound'): Promise<MediaInfo> {
  const sniffed = sniffMedia(await head(path))
  if (!sniffed) throw new Error('not video or sound')
  // Only an ISO box can turn out to be either (a sound-only MP4): anything
  // else is known from its bytes, and the other engine's to read.
  if (sniffed !== 'mp4' && sniffed !== 'mov' && FORMATS[sniffed].media !== want) {
    throw new Error(`not ${want}`)
  }
  const bytes = (await stat(path)).size
  const tools = await findFfmpeg()
  let facts: MediaFacts | undefined
  if (tools) {
    try {
      facts = await probeMedia(path, tools)
    } catch (e) {
      throw corruptSource(path, e)
    }
    if (facts.duration <= 0 || (!facts.video && !facts.audio)) throw corruptSource(path, facts)
  }
  const format = formatOf(sniffed, facts)
  if (FORMATS[format].media !== want) throw new Error(`not ${want}`)
  return { kind: 'media', path, format, bytes, ...(facts ? { facts } : {}) }
}

/** Whether Forge's own ffmpeg (the video extension) can be downloaded on this computer. */
async function videoOffered(): Promise<boolean> {
  const { assetFor, catalogEntry } = await import('../extensions/catalog.js')
  const entry = catalogEntry('video')
  return entry !== undefined && assetFor(entry) !== undefined
}

/** The facts of a job's source: as probed, or read now (a GIF probed by the image engine). */
async function factsOf(source: SourceInfo, tools: Ffmpeg): Promise<MediaFacts> {
  if (source.kind === 'media' && source.facts) return source.facts
  try {
    return await probeMedia(source.path, tools)
  } catch (e) {
    throw corruptSource(source.path, e)
  }
}

/** The seconds a job's output will have: its cut, at its speed. */
function outputSeconds(job: Extract<Job, { op: 'convert' }>, duration: number): number {
  const m = job.options.media ?? {}
  const start = m.cut?.start ?? 0
  const end = Math.min(m.cut?.end ?? duration, duration)
  return Math.max(0, end - start) / (m.speed ?? 1)
}

function sizeTo(job: Job, targetBytes: number): { floor: number } | undefined {
  if (job.op !== 'convert') return undefined
  const source = job.sources[0]
  const facts = source.kind === 'media' ? source.facts : undefined
  if (!facts) return undefined
  const m = job.options.media ?? {}
  const floor = mediaFloor(
    { ...facts, duration: outputSeconds(job, facts.duration) },
    {
      soundOnly: FORMATS[job.target].media === 'sound',
      mute: m.mute === true || job.target === 'gif',
    },
  )
  return targetBytes < floor ? { floor } : undefined
}

/** loudnorm's measurement, from its JSON at the end of ffmpeg's report. */
function measured(report: string): string {
  const json = report.slice(report.lastIndexOf('{'), report.lastIndexOf('}') + 1)
  const m = JSON.parse(json) as Record<string, string>
  return [
    `measured_I=${m.input_i}`,
    `measured_TP=${m.input_tp}`,
    `measured_LRA=${m.input_lra}`,
    `measured_thresh=${m.input_thresh}`,
    `offset=${m.target_offset}`,
  ].join(':')
}

async function sweep(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => rm(p, { force: true }).catch(() => {})))
  for (const p of paths) releaseTemp(p)
}

/**
 * A compress of a video with alpha into MOV, on a Mac with `avconvert`:
 * HEVC with alpha, by Apple's encoder (see `avconvert.ts`). Made H.264 it
 * lost the transparency. Not with a size to fit, which avconvert cannot aim
 * at, nor with an edit, which it cannot make.
 */
export function keepsAlphaByApple(
  job: Extract<Job, { op: 'convert' }>,
  facts: MediaFacts,
  apple: boolean,
): boolean {
  const m = job.options.media ?? {}
  return (
    apple &&
    facts.video?.alpha === true &&
    job.target === 'mov' &&
    job.options.compress !== undefined &&
    Object.keys(m).length === 0
  )
}

/** What each video encoder is called in a warning. */
const ENCODER_LABELS: [RegExp, string][] = [
  [/h264|x264/, 'H.264'],
  [/hevc|x265/, 'HEVC'],
  [/^mpeg4$/, 'MPEG-4'],
  [/vp9/, 'VP9'],
]

/**
 * The encoder that lost a video's alpha, as a warning names it, or undefined
 * when the output keeps it: the stream copied, a pixel format with alpha
 * (WebM's VP9, ProRes 4444), a format whose pixels are see-through or solid
 * (GIF), or no picture at all.
 */
export function alphaDropped(plan: EncodePlan, target: FormatId): string | undefined {
  if (FORMATS[target].media === 'sound' || FORMATS[target].hardAlpha) return undefined
  if (plan.copies.video) return undefined
  const args = plan.steps.at(-1)?.args ?? []
  const flag = (name: string) => {
    const at = args.lastIndexOf(name)
    return at === -1 ? undefined : args[at + 1]
  }
  if (flag('-pix_fmt')?.startsWith('yuva')) return undefined
  const encoder = flag('-c:v') ?? ''
  return ENCODER_LABELS.find(([re]) => re.test(encoder))?.[1] ?? FORMATS[target].label
}

async function run(
  job: Job,
  onPhase: (progress: Progress) => void,
  signal?: AbortSignal,
): Promise<Result> {
  if (job.op !== 'convert') throw new Error(`media engines only convert, not ${job.op}`)
  if (signal?.aborted) throw signal.reason ?? new Error('aborted')
  const source = job.sources[0]
  const output = job.outputs[0]
  const tools = await findFfmpeg()
  if (!tools) throw ffmpegMissing(source.path, process.platform, await videoOffered())
  const facts = await factsOf(source, tools)
  const m = job.options.media
  if ((m?.cleanup || m?.loudness !== undefined) && !facts.audio) throw noSoundToEdit(source.path)
  // Read again before the output is put in place: a source overwritten mid-run
  // (or still being written) would give a short file that looks whole.
  const before = await stat(source.path).catch(() => undefined)

  const tag = randomBytes(6).toString('hex')
  const temp = tempBeside(output, tag)
  const passlog = join(dirname(output), `.forge-pass-${tag}`)
  const leftovers = [
    temp,
    `${passlog}-0.log`,
    `${passlog}-0.log.temp`,
    `${passlog}-0.log.mbtree`,
    `${passlog}-0.log.mbtree.temp`,
  ]
  const warnings: Warning[] = []

  const planFor = (platform: NodeJS.Platform, options = job.options): EncodePlan =>
    planEncode({
      input: source.path,
      output: temp,
      target: job.target,
      from: source.format,
      facts,
      options,
      platform,
      os: process.platform,
      passlog,
      ...(tools.has ? { has: tools.has } : {}),
    })
  let options = job.options
  // Refused before anything is made: an encoder this ffmpeg lacks throws here.
  let plan = planFor(process.platform)
  if (plan.duration <= 0) {
    throw cutKeepsNothing(source.path, timeOf(facts.duration))
  }
  await prepareOutputDir(output)
  /** The platform planned for: 'linux' once Apple's encoder refused, so a retry stays in software. */
  let planned: NodeJS.Platform = process.platform

  // A copied cut can only start on a keyframe: start on the one at or before
  // the asked start, keep the asked end, and say where it landed.
  const cut = options.media?.cut
  if (plan.copies.video && cut && cut.start > 0) {
    const key = await keyframeAtOrBefore(source.path, cut.start, tools)
    if (key !== undefined && cut.start - key > 0.05) {
      options = { ...options, media: { ...options.media, cut: { ...cut, start: key } } }
      plan = planFor(process.platform, options)
      warnings.push({
        code: 'media-cut-keyframe',
        message: `It starts at ${timeOf(key)}, the keyframe just before ${timeOf(cut.start)}.`,
      })
    }
  }

  /** Passes already run for this output: a retry's passes count on from them. */
  let passesRun = 0
  const steps = async (p: EncodePlan) => {
    const before = passesRun
    let loudness = ''
    let noise = ''
    for (const step of p.steps) {
      const args = step.args.map((a) =>
        a.replace(LOUDNORM_MEASURED, loudness).replace(NOISE_FLOOR, noise),
      )
      const report = await runFfmpeg(args, {
        tools,
        signal,
        report: step.measures !== undefined,
        onTime: (s) =>
          onPhase({
            phase: 'time',
            done: Math.min(s, p.duration),
            total: p.duration,
            ...(step.pass
              ? { pass: { at: before + step.pass.at, of: before + step.pass.of } }
              : {}),
          }),
      })
      if (step.measures === 'loudness') loudness = measured(report)
      if (step.measures === 'noise') noise = String(noiseFloorOf(report))
    }
    passesRun = before + Math.max(0, ...p.steps.map((s) => s.pass?.of ?? 0))
  }

  const byApple = keepsAlphaByApple(job, facts, hasAvconvert())
  let appleMade = false
  const encode = async (): Promise<void> => {
    if (byApple) {
      try {
        await hevcWithAlpha(source.path, temp, {
          signal,
          onShare: (share) =>
            onPhase({ phase: 'time', done: share * plan.duration, total: plan.duration }),
        })
        appleMade = true
        return
      } catch (e) {
        if (signal?.aborted) throw e
        // Refused (an odd size, a codec it cannot read): ffmpeg, as before.
        await rm(temp, { force: true })
      }
    }
    await steps(plan)
  }

  // Held from here: whatever ends Forge mid-encode removes them.
  for (const p of leftovers) holdTemp(p)
  try {
    try {
      await encode()
    } catch (e) {
      // Apple's hardware encoder can refuse (an Intel Mac, a size it won't
      // take): the same job in software.
      if (signal?.aborted) throw e
      if (!plan.steps.some((s) => s.args.some((a) => a.endsWith('_videotoolbox')))) throw e
      planned = 'linux'
      plan = planFor(planned, options)
      // Nothing of the refused try is kept: the count starts again.
      passesRun = 0
      await steps(plan)
    }
    // Two passes land within a percent or so; a near miss gets another try
    // aimed lower, so a size asked for is a size kept (never over it).
    const asked = options.media?.targetBytes
    for (const k of [0.95, 0.9]) {
      if (asked === undefined || (await stat(temp)).size <= asked) break
      options = { ...options, media: { ...options.media, targetBytes: Math.floor(asked * k) } }
      plan = planFor(planned, options)
      await steps(plan)
    }
    // A size asked for is a size kept, and compress never writes a bigger
    // file: missed either way, nothing is written and the reason is said.
    const made = (await stat(temp)).size
    if (asked !== undefined && made > asked) {
      throw targetUnreachable(source, job.options.media?.targetBytes ?? asked, made)
    }
    if (job.options.compress !== undefined && made >= source.bytes) {
      throw cannotCompressMore(source.path, source.bytes, made)
    }
    const after = await stat(source.path).catch(() => undefined)
    // Gone is fine: what was open was read whole.
    if (before && after && (after.size !== before.size || after.mtimeMs !== before.mtimeMs)) {
      throw sourceChanged(source.path)
    }
    await renameAtomic(temp, output)
    releaseTemp(temp)
  } catch (e) {
    await sweep(leftovers)
    if (signal?.aborted || isForgeError(e)) throw e
    throw conversionFailed(source.path, e, source.format)
  }
  await sweep(leftovers.slice(1))

  const v = facts.video
  const dropped = v?.alpha && !appleMade ? alphaDropped(plan, job.target) : undefined
  if (dropped !== undefined) {
    const name = displayName(source.path)
    warnings.push({
      code: 'media-alpha-dropped',
      message:
        job.options.media?.targetBytes !== undefined
          ? `${name} has transparency, and it could not be kept at this size.`
          : `${name} has transparency, and ${dropped} cannot keep it.`,
    })
  }
  // Said only when the picture really changed: evening an odd side is not a change.
  if (plan.fitted && v && (plan.fitted.width < v.width - 2 || plan.fitted.fps < v.fps)) {
    const size = formatBytes(job.options.media?.targetBytes ?? 0)
    warnings.push({
      code: 'media-fitted',
      message: `To fit ${size} it is now ${plan.fitted.width}×${plan.fitted.height} at ${plan.fitted.fps} fps.`,
    })
  }
  return { job, outputBytes: (await stat(output)).size, warnings }
}

/**
 * Why the ffmpeg found cannot write `target` from this source at all — the
 * plain conversion would need an encoder it was built without — or
 * undefined. Asked when a format is picked, so the refusal comes before the
 * questions after it; the run asks again with its own options. Nothing is
 * known (no ffmpeg looked for yet, no list read from it): undefined.
 */
export function encodeRefusal(source: SourceInfo, target: FormatId): ForgeError | undefined {
  if (source.kind !== 'media' || !source.facts) return undefined
  const has = knownFfmpeg()?.has
  if (!has) return undefined
  try {
    planEncode({
      input: source.path,
      output: source.path,
      target,
      from: source.format,
      facts: source.facts,
      options: { background: '#ffffff', keepMetadata: false },
      platform: process.platform,
      passlog: '',
      has,
    })
    return undefined
  } catch (e) {
    if (isForgeError(e) && e.code === 'encoder-missing') return e
    return undefined
  }
}

const set = (ids: FormatId[]) => new Set<FormatId>(ids)

/** What a video can become: no sound formats without sound, no HEVC for an HEVC. */
function videoWritesFor(source: SourceInfo): ReadonlySet<FormatId> {
  const facts = source.kind === 'media' ? source.facts : undefined
  const silent = source.kind === 'image' || (facts !== undefined && facts.audio === undefined)
  return set(
    VIDEO_WRITES.filter((id) => {
      if (silent && FORMATS[id].media === 'sound') return false
      if (id === 'hevc' && facts?.video?.codec === 'hevc') return false
      return true
    }),
  )
}

export const videoEngine: Engine = {
  id: 'video',
  reads: set(VIDEO_READS),
  writes: set(VIDEO_WRITES),
  ops: new Set(['convert']),
  probe: (path) => probeAs(path, 'video'),
  alone: true,
  run,
  sizeTo,
  writesFor: videoWritesFor,
}

export const soundEngine: Engine = {
  id: 'sound',
  reads: set(SOUND_READS),
  writes: set(SOUND_WRITES),
  ops: new Set(['convert']),
  probe: (path) => probeAs(path, 'sound'),
  alone: true,
  run,
  sizeTo,
}
