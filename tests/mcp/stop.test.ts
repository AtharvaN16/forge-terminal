import { execFileSync, spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'

const entry = join(process.cwd(), 'src', 'index.ts')

function ffmpegsIn(dir: string): string[] {
  try {
    return execFileSync('pgrep', ['-fl', 'ffmpeg'], { encoding: 'utf8' })
      .split('\n')
      .filter((l) => l.includes(dir))
  } catch {
    return []
  }
}

async function until(test: () => Promise<boolean> | boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return test()
}

/**
 * The CLI's leak, in `forge mcp`: a client that hangs up or a signal while
 * forge_convert encodes a video must not leave ffmpeg running or a temp
 * behind. (Convert never got the call's signal before, so a cancel or a
 * hang-up could not stop it.)
 */
describe.skipIf(!ffmpegHere || process.platform === 'win32')('forge mcp stopped mid-encode', () => {
  let clip: string
  beforeAll(async () => {
    clip = await makeClip({ seconds: 40, width: 1280, height: 720 })
  }, 60_000)

  it.each(['hang-up', 'SIGTERM'] as const)(
    '%s kills ffmpeg and leaves nothing',
    async (how) => {
      const out = await makeTempDir()
      // Node itself, not tsx's CLI, which would run the server in a second node.
      const mcp = spawn(process.execPath, ['--import', 'tsx', entry, 'mcp'], {
        stdio: ['pipe', 'ignore', 'ignore'],
      })
      const exited = new Promise<number | null>((r) => mcp.once('close', (c) => r(c)))
      const send = (m: object) => mcp.stdin.write(`${JSON.stringify(m)}\n`)
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 't', version: '0' },
        },
      })
      send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'forge_convert', arguments: { paths: [clip], to: 'webm', output: out } },
      })
      expect(await until(async () => (await readdir(out)).length > 0, 20_000)).toBe(true)
      if (how === 'hang-up') mcp.stdin.end()
      else mcp.kill('SIGTERM')
      await exited
      expect(await until(() => ffmpegsIn(out).length === 0, 2000)).toBe(true)
      expect(await readdir(out)).toEqual([])
    },
    40_000,
  )
})
