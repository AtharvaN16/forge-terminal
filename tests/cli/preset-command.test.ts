import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PresetIntent } from '../../src/cli/args.js'
import { runPresetCommand } from '../../src/cli/preset-command.js'
import { savePreferences } from '../../src/config/preferences.js'
import { makeGradientPng, makeHeic, makeTempDir, makeTransparentPng } from '../helpers/fixtures.js'

/**
 * `--preset` and the right-click menu's preset items (which run it with
 * `keepBoth`): a click in Finder has no one to ask Replace or Keep both, so
 * it keeps both, as Sharpen in Forge does.
 */
const saved = process.env.XDG_CONFIG_HOME
beforeEach(async () => {
  process.env.XDG_CONFIG_HOME = await mkdtemp(join(tmpdir(), 'forge-cfg-'))
  await savePreferences({
    presets: [
      {
        name: 'webblog',
        steps: { to: 'jpeg', quality: 80, resize: { width: 16 } },
        saveTo: 'same',
      },
    ],
  })
})
afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = saved
})

const intent = (inputs: string[], o: Partial<PresetIntent> = {}): PresetIntent => ({
  kind: 'preset',
  inputs,
  name: 'webblog',
  force: false,
  recursive: false,
  debug: false,
  ...o,
})

describe('runPresetCommand', () => {
  it('runs the preset beside the file, as it says', async () => {
    const dir = await makeTempDir()
    const file = await makeGradientPng(dir, 'photo.png', 64)
    const report = await runPresetCommand(intent([file]))
    const out = report.results[0]?.job.outputs[0] as string
    expect(basename(out)).toBe('photo.jpg')
    expect((await sharp(out).metadata()).width).toBe(16)
  })

  it('keeps both when told to and the name is taken: photo (1).jpg, the first left alone', async () => {
    const dir = await makeTempDir()
    const file = await makeGradientPng(dir, 'photo.png', 64)
    await runPresetCommand(intent([file]))
    const report = await runPresetCommand(intent([file], { keepBoth: true }))
    expect(report.failures).toEqual([])
    expect(basename(report.results[0]?.job.outputs[0] as string)).toBe('photo (1).jpg')
  })

  it('writes a HEIC as a JPEG when the preset keeps the format: Forge cannot write HEIC', async () => {
    const dir = await makeTempDir()
    const heic = await makeHeic(dir, 'photo.heic')
    if (!heic) return
    await savePreferences({
      presets: [
        { name: 'small', steps: { compress: { dither: false }, quality: 40 }, saveTo: 'same' },
      ],
    })
    const report = await runPresetCommand(intent([heic], { name: 'small' }))
    expect(report.failures).toEqual([])
    expect(basename(report.results[0]?.job.outputs[0] as string)).toBe('photo.jpg')
  })

  it('skips a step with nothing to do (no empty edges) and runs the rest', async () => {
    const dir = await makeTempDir()
    const file = await makeGradientPng(dir, 'photo.png', 64)
    await savePreferences({
      presets: [{ name: 'tidy', steps: { trim: true, to: 'jpeg' }, saveTo: 'same' }],
    })
    const report = await runPresetCommand(intent([file], { name: 'tidy' }))
    expect(report.failures).toEqual([])
    expect(basename(report.results[0]?.job.outputs[0] as string)).toBe('photo.jpg')
  })

  it('skips a crop to a shape the picture already has', async () => {
    const dir = await makeTempDir()
    const file = await makeTransparentPng(dir, 'logo.png')
    const { width = 0, height = 0 } = await sharp(file).metadata()
    expect(width).toBe(height)
    await savePreferences({
      presets: [{ name: 'square', steps: { crop: { w: 1, h: 1 }, to: 'webp' }, saveTo: 'same' }],
    })
    const report = await runPresetCommand(intent([file], { name: 'square' }))
    expect(report.failures).toEqual([])
    expect(basename(report.results[0]?.job.outputs[0] as string)).toBe('logo.webp')
  })

  it('says when a step before the last made an animation a still', async () => {
    const dir = await makeTempDir()
    const gif = join(dir, 'loop.gif')
    const frames = Buffer.concat([0, 1, 2].map((i) => Buffer.alloc(16 * 8 * 3, 60 * (i + 1))))
    await sharp(frames, { raw: { width: 16, height: 24, channels: 3, pageHeight: 8 } })
      .gif()
      .toFile(gif)
    await savePreferences({
      presets: [
        { name: 'wide', steps: { crop: { w: 1, h: 1 }, maxBytes: 50_000 }, saveTo: 'same' },
      ],
    })
    const report = await runPresetCommand(intent([gif], { name: 'wide' }))
    expect(report.failures).toEqual([])
    expect(report.results[0]?.warnings.map((w) => w.code)).toContain('animation-flattened')
  })

  it('crops an animation it makes a still: the first frame, as a JPEG holds one', async () => {
    const dir = await makeTempDir()
    // Wider than tall, so a square crop has something to cut.
    const gif = join(dir, 'loop.gif')
    const frames = Buffer.concat([0, 1, 2].map((i) => Buffer.alloc(16 * 8 * 3, 60 * (i + 1))))
    await sharp(frames, { raw: { width: 16, height: 24, channels: 3, pageHeight: 8 } })
      .gif()
      .toFile(gif)
    await savePreferences({
      presets: [{ name: 'square', steps: { crop: { w: 1, h: 1 }, to: 'jpeg' }, saveTo: 'same' }],
    })
    const report = await runPresetCommand(intent([gif], { name: 'square' }))
    expect(report.failures).toEqual([])
    const m = await sharp(report.results[0]?.job.outputs[0] as string).metadata()
    expect(m.width).toBe(m.height)
  })
})
