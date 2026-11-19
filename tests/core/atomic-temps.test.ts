import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  holdTemp,
  liveTemps,
  prepareOutputDir,
  releaseTemp,
  removeLiveTemps,
  STALE_TEMP_MS,
  sweepStaleTemps,
  tempBeside,
} from '../../src/core/atomic.js'
import { makeTempDir } from '../helpers/fixtures.js'

const old = async (path: string) => {
  const t = new Date(Date.now() - STALE_TEMP_MS - 60_000)
  await utimes(path, t, t)
}

describe('core temps in flight', () => {
  it('holds every temp it names until released, and removes held ones on demand', async () => {
    const dir = await makeTempDir()
    const a = holdTemp(tempBeside(join(dir, 'a.png')))
    const b = holdTemp(tempBeside(join(dir, 'b.png')))
    await writeFile(a, 'x')
    await writeFile(b, 'x')
    expect(liveTemps()).toEqual(expect.arrayContaining([a, b]))
    releaseTemp(b)
    expect(liveTemps()).not.toContain(b)

    removeLiveTemps()
    expect((await readdir(dir)).sort()).toEqual([b.slice(dir.length + 1)])
    expect(liveTemps()).not.toContain(a)
  })
})

// QA 08-breaker minor: temps left by a crash (up to 155 MB) were never cleaned.
describe('core stale temp sweep', () => {
  it("removes only Forge's own temps, only old ones, only when no run here holds them", async () => {
    const dir = await makeTempDir()
    const stale = join(dir, '.forge-1514437acefe-large.png')
    const pass = join(dir, '.forge-pass-8a7efbf2060a-0.log.mbtree')
    const young = join(dir, '.forge-87aa279dc3bf-long.webm')
    const notOurs = join(dir, '.forge-notes.txt')
    const plain = join(dir, 'photo.png')
    const folder = join(dir, '.forge-d03f81b243d3-folder')
    for (const p of [stale, pass, young, notOurs, plain]) await writeFile(p, 'x')
    await mkdir(folder)
    for (const p of [stale, pass, notOurs, plain, folder]) await old(p)
    const held = holdTemp(tempBeside(join(dir, 'held.png')))
    await writeFile(held, 'x')
    await old(held)

    await sweepStaleTemps(dir)

    expect((await readdir(dir)).sort()).toEqual(
      [young, notOurs, plain, folder, held].map((p) => p.slice(dir.length + 1)).sort(),
    )
    releaseTemp(held)
  })

  it('sweeps a folder as Forge gets it ready to write into', async () => {
    const dir = await makeTempDir()
    const stale = join(dir, '.forge-0538a833015b-long.webm')
    await writeFile(stale, 'x')
    await old(stale)
    await prepareOutputDir(join(dir, 'out.webm'))
    expect(await readdir(dir)).toEqual([])
  })

  it('leaves a folder alone when it cannot be read', async () => {
    await expect(sweepStaleTemps('/no/such/folder/here')).resolves.toBeUndefined()
  })
})
