// Two forge runs aimed at one output: write-safety checks `existsSync` before
// either has written, so both pass it. The final rename is where the second
// one has to be refused (08-breaker #2), and it must stay atomic.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { renameAtomic, withoutReplacing, writeAtomic } from '../../src/core/atomic.js'
import { runPlan } from '../../src/core/execute-jobs.js'
import type { ImageInfo, Job } from '../../src/core/types.js'
import type { Engine } from '../../src/engines/types.js'
import { makeTempDir } from '../helpers/fixtures.js'

const image = (path: string): ImageInfo => ({
  kind: 'image',
  path,
  format: 'jpeg',
  bytes: 10,
  width: 1,
  height: 1,
  hasAlpha: false,
  frames: 1,
})

describe('withoutReplacing', () => {
  it('refuses a rename onto a file that appeared meanwhile, and keeps it', async () => {
    const dir = await makeTempDir()
    const out = join(dir, 'pic.png')
    const temp = join(dir, '.forge-x-pic.png')
    await writeFile(out, 'theirs')
    await writeFile(temp, 'ours')

    const error = await withoutReplacing(() => renameAtomic(temp, out)).catch((e: unknown) => e)

    expect((error as { code?: string }).code).toBe('output-exists')
    expect(await readFile(out, 'utf8')).toBe('theirs')
  })

  it('places the file when the name is free, leaving no temp behind', async () => {
    const dir = await makeTempDir()
    const out = join(dir, 'pic.png')
    await withoutReplacing(() => writeAtomic(out, new Uint8Array([1, 2])))
    expect([...(await readFile(out))]).toEqual([1, 2])
    expect(await readdir(dir)).toEqual(['pic.png'])
  })

  it('still replaces outside it (--force, the shell’s Replace)', async () => {
    const dir = await makeTempDir()
    const out = join(dir, 'pic.png')
    await writeFile(out, 'old')
    await writeAtomic(out, new Uint8Array([7]))
    expect([...(await readFile(out))]).toEqual([7])
  })
})

describe('runPlan without force', () => {
  const racing = (): Engine => ({
    id: 'race',
    reads: new Set(['jpeg']),
    writes: new Set(['png']),
    ops: new Set<Job['op']>(['convert']),
    probe: vi.fn(),
    // Another forge finishes first: the output appears after write-safety
    // looked, before this run's own rename.
    run: vi.fn(async (job: Job) => {
      const out = job.outputs[0] as string
      await mkdir(dirname(out), { recursive: true })
      await writeFile(out, 'other run')
      const outputBytes = await writeAtomic(out, new Uint8Array([1]))
      return { job, outputBytes, warnings: [] }
    }),
  })

  const job = (dir: string): Job => ({
    op: 'convert',
    sources: [image(join(dir, 'pic.jpg'))],
    outputs: [join(dir, 'out', 'pic.png')],
    target: 'png',
    options: { background: '#ffffff', keepMetadata: false },
  })

  it('fails the job as "already exists" instead of overwriting', async () => {
    const dir = await makeTempDir()
    const engine = racing()
    const outcome = await runPlan([job(dir)], { force: false, engineFor: () => engine })
    expect(outcome.results).toHaveLength(0)
    expect(outcome.failures[0]?.error).toMatchObject({ code: 'output-exists' })
    expect(await readFile(join(dir, 'out', 'pic.png'), 'utf8')).toBe('other run')
  })

  it('replaces it with force', async () => {
    const dir = await makeTempDir()
    const engine = racing()
    const outcome = await runPlan([job(dir)], { force: true, engineFor: () => engine })
    expect(outcome.failures).toHaveLength(0)
    expect([...(await readFile(join(dir, 'out', 'pic.png')))]).toEqual([1])
  })
})
