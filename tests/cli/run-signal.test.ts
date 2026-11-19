import { readdir } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { runIntent } from '../../src/cli/execute.js'
import { makeJpeg, makePdf, makeTempDir } from '../helpers/fixtures.js'

/**
 * A stopped run starts no job, whatever kind it is. Only extension jobs got
 * the signal before: ctrl-c on a convert, compress, edit or page operation
 * could not stop it (QA 2026-11, convert #6), and an MCP client's cancel of
 * forge_convert did nothing.
 */
describe('runIntent with a stopped signal', () => {
  const stopped = () => {
    const c = new AbortController()
    c.abort()
    return c.signal
  }

  it.each([
    ['convert', (src: string) => [src, '--to', 'png']],
    ['compress', (src: string) => [src, '-q', '50']],
    ['edit', (src: string) => [src, '--resize', '50%']],
  ])('writes nothing for %s', async (_kind, args) => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'a.jpg')
    const report = await runIntent(parseArgs(args(src)) as never, { signal: stopped() })
    expect(report.results).toEqual([])
    expect(await readdir(dir)).toEqual(['a.jpg'])
  })

  it('writes nothing for a page operation', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf')
    const b = await makePdf(dir, 'b.pdf')
    const intent = parseArgs([a, b, '--merge'])
    const report = await runIntent(intent as never, { signal: stopped() })
    expect(report.results).toEqual([])
    expect((await readdir(dir)).sort()).toEqual(['a.pdf', 'b.pdf'])
  })
})
