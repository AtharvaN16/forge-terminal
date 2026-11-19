import { readdir } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { makePdf, makeTempDir } from '../helpers/fixtures.js'

// QA 05 #12: `--split every=500` on a shorter document wrote one copy of it.
describe('--split that would not split', () => {
  it('refuses every=N when N covers the whole document, and writes nothing', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf', 3)
    const result = await execute(parseArgs([a, '--split', 'every=3']))
    expect(result.exitCode).toBe(2)
    expect(result.stderr.join('\n')).toContain('Nothing to split')
    expect(result.stderr.join('\n')).toContain(
      'a.pdf has 3 pages; splitting every 3 makes only one file.',
    )
    expect(result.stderr.join('\n')).toContain('Use every=N with N below 3.')
    expect(await readdir(dir)).toEqual(['a.pdf'])
    await execute(parseArgs([a, '--split', 'every=500']))
    expect(await readdir(dir)).toEqual(['a.pdf'])
  })

  it('still splits when N is below the page count', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf', 3)
    const result = await execute(parseArgs([a, '--split', 'every=2']))
    expect(result.exitCode).toBe(0)
    expect((await readdir(dir)).sort()).toEqual(['a-1.pdf', 'a-2.pdf', 'a.pdf'])
  })
})
