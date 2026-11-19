// `forge probe … | head` closed the pipe early and Forge died with a raw
// "Unhandled 'error' event … write EPIPE" (07-cli #3). A reader that leaves
// is not an error: Forge stops quietly.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makePng, makeTempDir } from '../helpers/fixtures.js'
import { TSX_CLI } from '../helpers/run-forge.js'

const entry = join(process.cwd(), 'src', 'index.ts')

/** Runs forge with its stdout's reader gone before the first write. */
function closedReader(args: string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TSX_CLI, entry, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORGE_NO_NOTIFY: '1', FORGE_NO_MENU: '1' },
    })
    child.stdout?.destroy()
    let stderr = ''
    child.stderr?.setEncoding('utf8').on('data', (d: string) => {
      stderr += d
    })
    child.on('close', (code) => resolve({ code, stderr }))
  })
}

describe('a reader that closes the pipe early', () => {
  it.each([[['--formats']], [['--help']], [['scale', '6579FD']]])(
    'forge %j exits quietly',
    async (args) => {
      const run = await closedReader(args)
      expect(run.stderr).not.toMatch(/EPIPE|node:events/)
      expect(run.code).toBe(0)
    },
    20_000,
  )

  it('forge probe over many files exits quietly', async () => {
    const dir = await makeTempDir()
    const files = await Promise.all(Array.from({ length: 30 }, (_, i) => makePng(dir, `p${i}.png`)))
    const run = await closedReader(['probe', ...files])
    expect(run.stderr).not.toMatch(/EPIPE|node:events/)
    expect(run.code).toBe(0)
  }, 20_000)
})
