// The rule (EXIT_CODES_HELP): 1 when the same flags could work on another
// file, 2 when the command itself is invalid (07-cli #9, #10).
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { runWatch } from '../../src/cli/watch-command.js'
import { makeJpeg, makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'

async function watch(argv: string[]) {
  const intent = parseArgs(['watch', ...argv])
  if (intent.kind !== 'watch') throw new Error('not a watch')
  const out: string[] = []
  const err: string[] = []
  const code = await runWatch(intent, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    json: false,
    signal: new AbortController().signal,
  })
  return { code, out, err }
}

describe('forge watch refusing before it starts', () => {
  it('a folder that is not there is 1, on stderr', async () => {
    const dir = await makeTempDir()
    const run = await watch([join(dir, 'nope'), '--to', 'webp'])
    expect(run.code).toBe(1)
    expect(run.out).toEqual([])
    expect(run.err.join('\n')).toMatch(/not found|could not be found/i)
  })

  it('a file, not a folder, is still the command’s mistake (2), on stderr', async () => {
    const dir = await makeTempDir()
    const run = await watch([await makeJpeg(dir, 'photo.jpg'), '--to', 'webp'])
    expect(run.code).toBe(2)
    expect(run.out).toEqual([])
    expect(run.err.join('\n')).toMatch(/not a folder/i)
  })
})

describe.skipIf(!ffmpegHere)('--cut past the end of the file', () => {
  it('is 1: the same --cut fits a longer file', async () => {
    const clip = await makeClip({ seconds: 1, ext: 'mp4' })
    const out = await execute(parseArgs([clip, '--cut', '0:05-0:08', '-o', `${clip}-cut.mp4`]))
    expect(out.exitCode).toBe(1)
    expect(out.stderr[0]).not.toBe('✕ Invalid arguments')
  }, 30_000)
})

describe('--version --json', () => {
  it('is one JSON document, as every --json answer is (07-cli #8)', async () => {
    const { vi } = await import('vitest')
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    let code: string | undefined
    let printed = ''
    try {
      parseArgs(['--version', '--json'])
    } catch (e) {
      code = (e as { code?: string }).code
    } finally {
      printed = write.mock.calls.map((c) => String(c[0])).join('')
      write.mockRestore()
    }
    expect(code).toBe('commander.version')
    expect(JSON.parse(printed)).toMatchObject({ forge: expect.any(String), ok: true })
  })
})
