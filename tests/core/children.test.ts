import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardChild, killLiveChildren, liveChildCount } from '../../src/core/children.js'

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(test: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (test()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return test()
}

describe.skipIf(process.platform === 'win32')('core children', () => {
  it('tracks a child while it runs, and kills it when asked', async () => {
    const child = guardChild(spawn('sleep', ['30'], { stdio: 'ignore' }))
    expect(liveChildCount()).toBe(1)
    const pid = child.pid ?? 0
    const closed = new Promise((r) => child.once('close', r))
    killLiveChildren()
    await closed
    expect(alive(pid)).toBe(false)
    expect(liveChildCount()).toBe(0)
  })

  it('forgets a child once it has exited on its own', async () => {
    const child = guardChild(spawn('true', [], { stdio: 'ignore' }))
    await new Promise((r) => child.once('close', r))
    expect(liveChildCount()).toBe(0)
  })

  // QA 08-breaker #1: kill -9 of Forge left ffmpeg running, reparented to launchd.
  it('takes the child down with it when Forge itself is killed -9', async () => {
    const children = join(process.cwd(), 'src', 'core', 'children.ts')
    const script = `
      import { spawn } from 'node:child_process'
      import { guardChild } from ${JSON.stringify(children)}
      const c = guardChild(spawn('sleep', ['30'], { stdio: 'ignore' }))
      process.stdout.write(String(c.pid) + '\\n')
      setInterval(() => {}, 1000)
    `
    // Not tsx's CLI: it runs the script in a second node, and -9 would hit only the wrapper.
    const parent = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '--eval', script],
      {
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
    const pid = await new Promise<number>((resolve) => {
      parent.stdout.setEncoding('utf8').once('data', (d: string) => resolve(Number(d.trim())))
    })
    expect(alive(pid)).toBe(true)
    parent.kill('SIGKILL')
    expect(await until(() => !alive(pid))).toBe(true)
  }, 20_000)
})
