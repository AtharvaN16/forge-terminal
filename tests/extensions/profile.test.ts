import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { boostAction } from '../../src/core/actions/extension.js'
import { runPlan } from '../../src/core/execute-jobs.js'
import { probe } from '../../src/engines/registry.js'
import { fakeExtensions } from '../helpers/fake-extension.js'
import { makeMultipageTiff, makeTempDir } from '../helpers/fixtures.js'
import { pinPlatform } from '../helpers/platform.js'

pinPlatform('darwin')
const fake = fakeExtensions()
afterEach(() => fake.restore())

/**
 * A boost that does what the real models do to colour: it reads the numbers
 * and writes them back with no profile. Here it copies the PNG and leaves out
 * its iCCP chunk, so the numbers are untouched and only the label is lost.
 */
const STRIPS_PROFILE = `
import { readFileSync, writeFileSync } from 'node:fs'
const a = process.argv.slice(2)
const get = (k) => a[a.indexOf(k) + 1]
const png = readFileSync(get('--in'))
const parts = [png.subarray(0, 8)]
for (let at = 8; at < png.length; ) {
  const length = png.readUInt32BE(at)
  const end = at + 12 + length
  if (png.toString('latin1', at + 4, at + 8) !== 'iCCP') parts.push(png.subarray(at, end))
  at = end
}
writeFileSync(get('--out'), Buffer.concat(parts))
console.log(JSON.stringify({ ok: true, width: 8, height: 8, ms: 1 }))
`

/** The colour a file shows, matched to sRGB through its own profile. */
const shown = async (path: string) => [
  ...(await sharp(path).toColourspace('srgb').raw().toBuffer()).subarray(0, 3),
]

async function boosted(input: string, dir: string, target?: string) {
  const home = await fake.home()
  await fake.install(home, 'boost')
  writeFileSync(join(home, 'forge', 'extensions', 'boost', '1.0.0', 'runner.mjs'), STRIPS_PROFILE)
  const [job] = boostAction.plan([await probe(input)], {
    scale: '2',
    output: dir,
    ...(target ? { target } : {}),
  })
  if (!job) throw new Error('no job planned')
  const outcome = await runPlan([job], { force: false })
  const result = outcome.results[0]
  if (!result) throw new Error(JSON.stringify(outcome.failures))
  return { out: job.outputs[0] as string, warnings: result.warnings }
}

describe('a boosted picture keeps its colours', () => {
  it('labels the result with the source profile the tool left out', async () => {
    const dir = await makeTempDir()
    const input = join(dir, 'p3.png')
    await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 30, g: 160, b: 90 } },
    })
      .withIccProfile('p3')
      .toFile(input)

    const { out } = await boosted(input, dir)

    expect((await sharp(out).metadata()).icc).toBeDefined()
    const [want, got] = [await shown(input), await shown(out)]
    for (let k = 0; k < 3; k++)
      expect(Math.abs((got[k] ?? 0) - (want[k] ?? 0))).toBeLessThanOrEqual(3)
  })

  it('says pages, not frames, when only the first page of a TIFF is boosted', async () => {
    const dir = await makeTempDir()
    const { warnings } = await boosted(await makeMultipageTiff(dir, 'scan.tif'), dir)
    expect(warnings).toEqual([
      { code: 'pages-dropped', message: 'scan.tif has 3 pages. Only the first page was used.' },
    ])
  })
})
