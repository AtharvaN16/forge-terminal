import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import type { Job } from '../../src/core/types.js'
import { imageEngine } from '../../src/engines/image.js'
import { probe } from '../../src/engines/registry.js'
import { makeTempDir } from '../helpers/fixtures.js'

const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc'
const mac = process.platform === 'darwin' && existsSync(SRGB)

/** A CMYK JPEG of a few dark and mid tones, where black point compensation shows. */
async function cmykJpeg(dir: string): Promise<string> {
  const path = join(dir, 'print.jpg')
  const w = 64
  const data = Buffer.alloc(w * w * 3)
  for (let i = 0; i < w * w; i++) {
    data[i * 3] = (i * 7) % 256
    data[i * 3 + 1] = (i * 3) % 128
    data[i * 3 + 2] = (i * 5) % 200
  }
  await sharp(data, { raw: { width: w, height: w, channels: 3 } })
    .toColourspace('cmyk')
    .jpeg({ quality: 95 })
    .toFile(path)
  return path
}

describe.skipIf(!mac)('a CMYK picture on a Mac', () => {
  it('is matched to sRGB as ColorSync (Preview) matches it', async () => {
    const dir = await makeTempDir()
    const input = await cmykJpeg(dir)
    expect((await sharp(input).metadata()).space).toBe('cmyk')
    const out = join(dir, 'print.png')
    const job: Job = {
      op: 'convert',
      sources: [await probe(input)],
      outputs: [out],
      target: 'png',
      options: { background: '#ffffff', keepMetadata: false },
    }
    await imageEngine.run(job, () => {})
    const apple = join(dir, 'apple.png')
    execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '--matchTo', SRGB, input, '--out', apple])
    const a = await sharp(out).removeAlpha().raw().toBuffer()
    const b = await sharp(apple).removeAlpha().raw().toBuffer()
    let max = 0
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs((a[i] ?? 0) - (b[i] ?? 0)))
    expect(max).toBeLessThanOrEqual(1)
  })

  it('goes into a PDF as it is, still CMYK', async () => {
    const dir = await makeTempDir()
    const input = await cmykJpeg(dir)
    const result = await execute(parseArgs([input, '--to', 'pdf']))
    expect(result.exitCode).toBe(0)
    const pdf = (await readFile(join(dir, 'print.pdf'))).toString('latin1')
    expect(pdf).toMatch(/DeviceCMYK|ICCBased/)
    expect(pdf).toContain('/DCTDecode')
  })
})
