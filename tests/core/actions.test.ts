import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES, type Preferences } from '../../src/config/preferences.js'
import { ACTIONS, actionsFor, convertAction } from '../../src/core/actions/index.js'
import { isForgeError } from '../../src/core/errors.js'
import type { ImageInfo, SourceInfo } from '../../src/core/types.js'

function source(over: Partial<ImageInfo> = {}): SourceInfo {
  return {
    kind: 'image',
    path: '/Users/me/Desktop/photo.jpg',
    format: 'jpeg',
    width: 3024,
    height: 4032,
    bytes: 4_200_000,
    hasAlpha: false,
    frames: 1,
    ...over,
  }
}

describe('action registry', () => {
  it('names what each action is doing while it runs, for the Working screen', () => {
    expect(Object.fromEntries(ACTIONS.map((a) => [a.id, a.verb]))).toEqual({
      convert: 'Converting',
      compress: 'Compressing',
      merge: 'Merging',
      split: 'Splitting',
      extract: 'Extracting',
      delete: 'Deleting',
      rotate: 'Rotating',
      trim: 'Trimming edges',
      resize: 'Resizing',
      crop: 'Cropping',
    })
  })

  it('registers convert, compress and the page actions', () => {
    expect(ACTIONS.map((a) => a.id)).toEqual([
      'convert',
      'compress',
      'merge',
      'split',
      'extract',
      'delete',
      'rotate',
      'trim',
      'resize',
      'crop',
    ])
  })

  it('offers convert for any image', () => {
    expect(actionsFor([source()]).map((a) => a.id)).toContain('convert')
  })
})

describe('convert action options', () => {
  it('offers a target select derived from the capability graph, never a fixed list', () => {
    const specs = convertAction.options([source()], {}, DEFAULT_PREFERENCES)
    const target = specs.find((s) => s.id === 'target')
    expect(target?.kind).toBe('select')
    if (target?.kind !== 'select') throw new Error('expected select')
    // Includes 'pdf': the pdf engine now reads jpeg among other image
    // formats, so the capability graph (invariant 2) offers it here with no
    // list edited by hand.
    expect(target.choices.map((c) => c.value)).toEqual([
      'png',
      'webp',
      'avif',
      'gif',
      'tiff',
      'pdf',
    ])
    expect(target.choices.every((c) => c.label.length > 0 && c.hint !== undefined)).toBe(true)
  })

  it('never offers heic, which sharp cannot encode', () => {
    const target = convertAction
      .options([source()], {}, DEFAULT_PREFERENCES)
      .find((s) => s.id === 'target')
    if (target?.kind !== 'select') throw new Error('expected select')
    expect(target.choices.map((c) => c.value)).not.toContain('heic')
  })

  it('never offers the source its own format as a target, since nothing would change', () => {
    const jpegTarget = convertAction
      .options([source({ format: 'jpeg' })], {}, DEFAULT_PREFERENCES)
      .find((s) => s.id === 'target')
    if (jpegTarget?.kind !== 'select') throw new Error('expected select')
    expect(jpegTarget.choices.map((c) => c.value)).not.toContain('jpeg')

    const pngTarget = convertAction
      .options([source({ format: 'png' })], {}, DEFAULT_PREFERENCES)
      .find((s) => s.id === 'target')
    if (pngTarget?.kind !== 'select') throw new Error('expected select')
    expect(pngTarget.choices.map((c) => c.value)).not.toContain('png')
  })

  it('names the source format in the label, so its absence from the list reads as intentional', () => {
    const target = convertAction
      .options([source({ format: 'jpeg' })], {}, DEFAULT_PREFERENCES)
      .find((s) => s.id === 'target')
    if (target?.kind !== 'select') throw new Error('expected select')
    expect(target.label).toBe('Convert JPEG to')
  })

  it('adds a quality slider once a lossy target is chosen', () => {
    const specs = convertAction.options([source()], { target: 'webp' }, DEFAULT_PREFERENCES)
    const quality = specs.find((s) => s.id === 'quality')
    expect(quality?.kind).toBe('slider')
    if (quality?.kind !== 'slider') throw new Error('expected slider')
    expect(quality.min).toBe(1)
    expect(quality.max).toBe(100)
    expect(quality.default).toBe(80)
  })

  it('opens the slider on the target format’s own default when the user set none (B2)', () => {
    const at = (target: string) => {
      const s = convertAction
        .options([source()], { target }, DEFAULT_PREFERENCES)
        .find((o) => o.id === 'quality')
      return s?.kind === 'slider' ? s.default : undefined
    }
    expect(at('jpeg')).toBe(82)
    expect(at('webp')).toBe(80)
    expect(at('avif')).toBe(50)
  })

  it('omits the quality slider for a lossless target', () => {
    const specs = convertAction.options([source()], { target: 'png' }, DEFAULT_PREFERENCES)
    expect(specs.find((s) => s.id === 'quality')).toBeUndefined()
  })

  it('offers a destination path with presets once a target is chosen', () => {
    const specs = convertAction.options([source()], { target: 'webp' }, DEFAULT_PREFERENCES)
    const dest = specs.find((s) => s.id === 'destination')
    expect(dest?.kind).toBe('path')
    if (dest?.kind !== 'path') throw new Error('expected path')
    // The configured default leads and is preselected — it is the whole point
    // of the setting. The source's own folder is still offered, just not first.
    expect(dest.default).toBe(join(homedir(), 'Desktop'))
    expect(dest.presets[0]?.label).toBe('Desktop')
    expect(dest.presets.map((p) => p.label)).toContain('Same location')
    // New subfolder is the shell's to add: it is named for the mode.
    expect(dest.presets.map((p) => p.label)).not.toContain('New subfolder')
    expect(dest.presets.find((p) => p.label === 'Downloads')?.path).toBe(
      join(homedir(), 'Downloads'),
    )
  })

  it('drops the Downloads preset rather than duplicating it when the source already lives there', () => {
    const inDownloads = source({ path: join(homedir(), 'Downloads', 'photo.jpg') })
    const specs = convertAction.options([inDownloads], { target: 'webp' }, DEFAULT_PREFERENCES)
    const dest = specs.find((s) => s.id === 'destination')
    if (dest?.kind !== 'path') throw new Error('expected path')

    const paths = dest.presets.map((p) => p.path)
    expect(new Set(paths).size).toBe(paths.length) // no two presets share a path
    // "Downloads" and "Same location" resolve to one folder here, and the more
    // specific label survives.
    expect(dest.presets.map((p) => p.label)).toContain('Same location')
    expect(dest.presets.filter((p) => p.path === join(homedir(), 'Downloads'))).toHaveLength(1)
  })
})

describe('convert action plan', () => {
  it('builds one job with the chosen values', () => {
    const s = source()
    const jobs = convertAction.plan([s], {
      target: 'webp',
      quality: 70,
      destination: '/Users/me/out',
    })
    expect(jobs).toHaveLength(1)
    const job = jobs[0]
    if (job?.op !== 'convert') throw new Error('expected convert')
    expect(job.target).toBe('webp')
    expect(job.outputs[0]).toBe(join('/Users/me/out/photo.webp'))
    expect(job.options.quality).toBe(70)
  })

  it('omits quality for a lossless target rather than passing a meaningless number', () => {
    const jobs = convertAction.plan([source()], { target: 'png', destination: '/Users/me/out' })
    const job = jobs[0]
    if (job?.op !== 'convert') throw new Error('expected convert')
    expect(job.options.quality).toBeUndefined()
  })

  it('defaults the background to white so transparency does not become black', () => {
    const jobs = convertAction.plan([source({ format: 'png' })], {
      target: 'jpeg',
      destination: '/out',
    })
    const job = jobs[0]
    if (job?.op !== 'convert') throw new Error('expected convert')
    expect(job.options.background).toBe('#ffffff')
  })
})

describe('convert action plan target validation', () => {
  function planCode(values: Record<string, unknown>): string {
    try {
      convertAction.plan([source()], values)
    } catch (e) {
      return isForgeError(e) ? e.code : `unexpected:${String(e)}`
    }
    return 'no-error'
  }

  it('throws a ForgeError, not a TypeError, when target is missing', () => {
    expect(planCode({})).toBe('invalid-arguments')
  })

  it('throws a ForgeError when target is the empty string', () => {
    expect(planCode({ target: '' })).toBe('invalid-arguments')
  })

  it('throws a ForgeError when target is not a format Forge knows', () => {
    expect(planCode({ target: 'xyz' })).toBe('invalid-arguments')
  })
})

describe('destination presets', () => {
  const source: SourceInfo = {
    kind: 'image',
    path: '/Users/x/Pictures/diagram.png',
    format: 'png',
    width: 10,
    height: 10,
    bytes: 100,
    hasAlpha: false,
    frames: 1,
  }

  const destination = (p: Preferences = DEFAULT_PREFERENCES) => {
    const spec = convertAction
      .options([source], { target: 'webp' }, p)
      .find((s) => s.id === 'destination')
    if (spec?.kind !== 'path') throw new Error('no destination spec')
    return spec
  }

  it('offers Desktop', () => {
    expect(destination().presets.map((x) => x.label)).toContain('Desktop')
    expect(destination().presets.find((x) => x.label === 'Desktop')?.path).toBe(
      join(homedir(), 'Desktop'),
    )
  })

  it('hoists the configured default to the top', () => {
    const p = { ...DEFAULT_PREFERENCES, defaultOutput: '~/Downloads' }
    expect(destination(p).presets[0]?.path).toBe(join(homedir(), 'Downloads'))
  })

  it('labels a hoisted built-in by its name, not its bare path', () => {
    const p = { ...DEFAULT_PREFERENCES, defaultOutput: '~/Downloads' }
    expect(destination(p).presets[0]?.label).toBe('Downloads')
  })

  it('preselects the configured default', () => {
    const p = { ...DEFAULT_PREFERENCES, defaultOutput: '~/Downloads' }
    expect(destination(p).default).toBe(join(homedir(), 'Downloads'))
  })

  it('adds a default that is not one of the built-in presets', () => {
    const p = { ...DEFAULT_PREFERENCES, defaultOutput: '/tmp/somewhere' }
    expect(destination(p).presets[0]?.path).toBe('/tmp/somewhere')
  })

  it('never lists the same folder twice, even when the source lives in the default', () => {
    const onDesktop = { ...source, path: join(homedir(), 'Desktop', 'diagram.png') }
    const spec = convertAction
      .options([onDesktop], { target: 'webp' }, DEFAULT_PREFERENCES)
      .find((s) => s.id === 'destination')
    if (spec?.kind !== 'path') throw new Error('no destination spec')
    const paths = spec.presets.map((x) => x.path)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('still offers the other presets alongside the default', () => {
    const labels = destination().presets.map((x) => x.label)
    expect(labels).toContain('Same location')
    expect(labels).toContain('Downloads')
  })
})

describe('quality default', () => {
  const source: SourceInfo = {
    kind: 'image',
    path: '/tmp/a.png',
    format: 'png',
    width: 10,
    height: 10,
    bytes: 100,
    hasAlpha: false,
    frames: 1,
  }

  it('opens the slider on the configured quality, not a hardcoded 80', () => {
    const p = { ...DEFAULT_PREFERENCES, quality: 55 }
    const spec = convertAction
      .options([source], { target: 'webp' }, p)
      .find((s) => s.id === 'quality')
    if (spec?.kind !== 'slider') throw new Error('no quality spec')
    expect(spec.default).toBe(55)
  })
})

describe('convertAction honours the fill colour it is given', () => {
  const doc = {
    kind: 'document' as const,
    path: '/Users/me/report.pdf',
    format: 'pdf' as const,
    bytes: 1000,
    pages: 3,
    encrypted: false,
  }

  it('uses the background it was handed, not a hardcoded white', () => {
    // `--background` works for an image conversion but was silently ignored
    // for a document, because plan() hardcoded '#ffffff'. Same flag, two
    // behaviours depending on the source kind.
    const [job] = convertAction.plan([doc], { target: 'jpeg', background: '#ff8000' })
    expect(job?.op === 'convert' && job.options.background).toBe('#ff8000')
  })

  it('still defaults to white when no background is given', () => {
    // The shell has no background control and passes nothing, so the default
    // has to survive this change.
    const [job] = convertAction.plan([doc], { target: 'jpeg' })
    expect(job?.op === 'convert' && job.options.background).toBe('#ffffff')
  })

  it('ignores a non-string background rather than trusting it', () => {
    const [job] = convertAction.plan([doc], { target: 'jpeg', background: 42 })
    expect(job?.op === 'convert' && job.options.background).toBe('#ffffff')
  })
})

describe('page selection keeps naming and ordering in step', () => {
  const doc = {
    kind: 'document' as const,
    path: '/Users/me/report.pdf',
    format: 'pdf' as const,
    bytes: 1000,
    pages: 12,
    encrypted: false,
  }

  /** The Nth output must hold the Nth selected page. Phase 3 shipped a bug
   *  where the engine ordered pages one way and the naming another, so
   *  `doc-p5.pdf` contained page 2. Every test that existed used ascending
   *  pages, which cannot tell "preserved" apart from "coincidentally sorted". */
  const planFor = (pages: number[]) => {
    const [job] = convertAction.plan([doc], { target: 'jpeg', pages })
    if (job?.op !== 'convert') throw new Error('expected a convert job')
    return job
  }

  it('normalises a non-ascending selection rather than trusting the order given', () => {
    const job = planFor([4, 0, 2])
    expect(job.options.pages).toEqual([0, 2, 4])
  })

  it('names each output after the page it actually holds', () => {
    // The correspondence itself: outputs[i] must be named for pages[i].
    const job = planFor([4, 0, 2])
    const names = job.outputs.map((p) => basename(p))
    expect(names).toEqual(['report-1.jpg', 'report-3.jpg', 'report-5.jpg'])
    expect(job.options.pages).toEqual([0, 2, 4])
  })

  it('drops duplicates instead of writing the same page twice', () => {
    const job = planFor([2, 2, 0])
    expect(job.options.pages).toEqual([0, 2])
    expect(job.outputs).toHaveLength(2)
  })

  it('keeps outputs and pages the same length, which the engine requires', () => {
    // pdfium throws on a mismatch, so a plan that violates this is a crash.
    for (const sel of [[0], [4, 0, 2], [11, 0], [2, 2, 0]]) {
      const job = planFor(sel)
      expect(job.outputs.length).toBe(job.options.pages?.length)
    }
  })
})

describe('convert action stays document-target-aware, not just document-kind-aware', () => {
  const pdfSource = {
    kind: 'document' as const,
    path: '/Users/me/report.pdf',
    format: 'pdf' as const,
    bytes: 1000,
    pages: 3,
    encrypted: false,
  }
  const docxSource = {
    kind: 'document' as const,
    path: '/Users/me/report.docx',
    format: 'docx' as const,
    bytes: 1000,
    pages: 3,
    encrypted: false,
  }

  it('still offers pages/dpi when a pdf targets an image (a real rasterisation)', () => {
    const specs = convertAction.options([pdfSource], { target: 'jpeg' }, DEFAULT_PREFERENCES)
    expect(specs.some((s) => s.id === 'pages')).toBe(true)
    expect(specs.some((s) => s.id === 'dpi')).toBe(true)
  })

  it('marks the default resolution as a default, not with a hint saying so', () => {
    const specs = convertAction.options([pdfSource], { target: 'jpeg' }, DEFAULT_PREFERENCES)
    const dpi = specs.find((s) => s.id === 'dpi')
    if (dpi?.kind !== 'select') throw new Error('no dpi select')
    const def = dpi.choices.find((c) => c.value === dpi.default)
    expect(def?.badge).toBe('default')
    expect(dpi.choices.some((c) => c.hint === 'default')).toBe(false)
  })

  it('does not offer pages/dpi when a pdf targets docx — not a rasterisation', () => {
    const specs = convertAction.options([pdfSource], { target: 'docx' }, DEFAULT_PREFERENCES)
    expect(specs.some((s) => s.id === 'pages')).toBe(false)
    expect(specs.some((s) => s.id === 'dpi')).toBe(false)
  })

  it('does not offer pages/dpi for a docx source at all', () => {
    const specs = convertAction.options([docxSource], { target: 'pdf' }, DEFAULT_PREFERENCES)
    expect(specs.some((s) => s.id === 'pages')).toBe(false)
    expect(specs.some((s) => s.id === 'dpi')).toBe(false)
  })

  it('plans a single-output job for pdf -> docx, not a per-page raster job', () => {
    const [job] = convertAction.plan([pdfSource], { target: 'docx', destination: '/out' })
    if (job?.op !== 'convert') throw new Error('expected convert')
    expect(job.outputs).toEqual([join('/out/report.docx')])
    expect(job.options.pages).toBeUndefined()
  })
})

describe('convert target size expectations', () => {
  /**
   * The user going to /convert from a missed target size is looking for a
   * format that gets *smaller*. A lossless target cannot do that for a
   * photograph — it keeps every pixel — so the row says so rather than
   * letting them find out by writing a bigger file. Told, never blocked:
   * a lossless copy is a legitimate thing to want.
   */
  it('warns that a lossless target is likely bigger than a lossy source', () => {
    const specs = convertAction.options([source({ format: 'jpeg' })], {}, DEFAULT_PREFERENCES)
    const target = specs.find((s) => s.id === 'target')
    if (target?.kind !== 'select') throw new Error('expected a target select')

    const png = target.choices.find((c) => c.value === 'png')
    expect(png?.hint).toContain('likely bigger')
    expect(png?.tone).toBe('warn')

    // Lossy to lossy is not a claim this can make honestly — it depends on
    // the quality each side is encoded at, which is not known here.
    expect(target.choices.find((c) => c.value === 'webp')?.tone).toBeUndefined()
  })

  it('marks a lossy target as likely smaller than a lossless source', () => {
    const specs = convertAction.options([source({ format: 'png' })], {}, DEFAULT_PREFERENCES)
    const target = specs.find((s) => s.id === 'target')
    if (target?.kind !== 'select') throw new Error('expected a target select')

    const webp = target.choices.find((c) => c.value === 'webp')
    expect(webp?.hint).toContain('likely smaller')
    expect(webp?.tone).toBe('ok')
  })
})
