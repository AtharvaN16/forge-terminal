import { describe, expect, it, vi } from 'vitest'
import { lazy, quietPdfLib } from '../../src/engines/libs.js'

describe('lazy', () => {
  it('does not load until first asked', () => {
    let calls = 0
    lazy(async () => ++calls)
    expect(calls).toBe(0)
  })

  it('shares one load between concurrent first callers', async () => {
    let calls = 0
    const load = lazy(async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 10))
      return calls
    })
    const [a, b] = await Promise.all([load(), load()])
    expect(calls).toBe(1)
    expect(a).toBe(1)
    expect(b).toBe(1)
    expect(await load()).toBe(1)
  })
})

describe('quietPdfLib', () => {
  it("drops only pdf-lib's notes, and puts console.warn back after overlapping reads", async () => {
    const before = console.warn
    const seen: unknown[] = []
    console.warn = (...args: unknown[]) => seen.push(args[0])
    const tick = () => new Promise((r) => setTimeout(r, 5))
    try {
      await Promise.all([
        quietPdfLib(async () => {
          console.warn('Trying to parse invalid object: {"line":1})')
          await tick()
          console.warn('Invalid object ref: 13 0 R')
        }),
        quietPdfLib(async () => {
          await tick()
          await tick()
          console.warn('something else')
        }),
      ])
      console.warn('after')
      expect(seen).toEqual(['something else', 'after'])
    } finally {
      console.warn = before
    }
  })

  it('puts console.warn back when the read fails', async () => {
    const before = console.warn
    await expect(quietPdfLib(() => Promise.reject(new Error('bad')))).rejects.toThrow('bad')
    expect(console.warn).toBe(before)
    vi.restoreAllMocks()
  })
})
