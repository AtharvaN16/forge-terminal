import { execFileSync, spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'

const entry = join(process.cwd(), 'src', 'index.ts')

/** ffmpeg processes still writing into `dir`. */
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
 * QA 2026-11 (breaker #1, convert #6): ctrl-c, SIGTERM or SIGHUP on a CLI
 * video convert ended Forge, but its ffmpeg encoded on, orphaned, into a
 * hidden `.forge-*` temp that was never renamed. Now: the child is killed,
 * the temp removed, and Forge exits with the signal's status at once.
 */
describe.skipIf(!ffmpegHere || process.platform === 'win32')('a stopped CLI encode', () => {
  let clip: string
  beforeAll(async () => {
    clip = await makeClip({ seconds: 40, width: 1280, height: 720 })
  }, 60_000)

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ] as const)(
    '%s kills ffmpeg, leaves nothing and exits %i',
    async (signal, code) => {
      const out = await makeTempDir()
      // Node itself, not tsx's CLI: that runs Forge in a second node, and the
      // signal would reach only the wrapper.
      const forge = spawn(
        process.execPath,
        ['--import', 'tsx', entry, clip, '-t', 'webm', '-o', `${out}/`],
        { stdio: 'ignore', env: { ...process.env, FORGE_NO_NOTIFY: '1' } },
      )
      const exited = new Promise<number | null>((r) => forge.once('close', (c) => r(c)))
      // Encoding: ffmpeg is writing its temp.
      expect(await until(async () => (await readdir(out)).length > 0, 20_000)).toBe(true)
      expect(ffmpegsIn(out).length).toBeGreaterThan(0)
      const sent = Date.now()
      forge.kill(signal)
      expect(await exited).toBe(code)
      expect(Date.now() - sent).toBeLessThan(2000)
      expect(await until(() => ffmpegsIn(out).length === 0, 2000)).toBe(true)
      expect(await readdir(out)).toEqual([])
    },
    40_000,
  )
})

/**
 * QA 2026-11 (screens #1): an image encode cannot be interrupted, and
 * `process.exit` joins the thread pool it runs on, so Forge waited the whole
 * encode out after ctrl-c. Now it dies by the signal a second later, the
 * encode's result unwritten.
 */
describe.skipIf(process.platform === 'win32')('a stopped CLI image encode', () => {
  it('SIGINT ends Forge within about a second and writes nothing', async () => {
    const dir = await makeTempDir()
    const src = join(dir, 'noise.jpg')
    await sharp({
      create: {
        width: 6000,
        height: 4000,
        channels: 3,
        background: '#808080',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .jpeg()
      .toFile(src)
    const out = await makeTempDir()
    const forge = spawn(
      process.execPath,
      ['--import', 'tsx', entry, src, '-t', 'avif', '-o', `${out}/`],
      { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, FORGE_NO_NOTIFY: '1' } },
    )
    const exited = new Promise<number | null>((r) => forge.once('close', (c) => r(c)))
    // The encode is under way once Forge has had a few seconds.
    await new Promise((r) => setTimeout(r, 4000))
    const sent = Date.now()
    forge.kill('SIGINT')
    await exited
    expect(Date.now() - sent).toBeLessThan(2500)
    expect(await readdir(out)).toEqual([])
  }, 60_000)
})
