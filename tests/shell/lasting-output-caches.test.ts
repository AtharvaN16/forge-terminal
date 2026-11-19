import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
// @ts-expect-error a build script, plain JavaScript
import { patchInkOutput } from '../../scripts/ink-lasting-caches.mjs'
import { GenerationalMap, lastingOutputCaches } from '../../src/shell/lasting-output-caches.js'
import { makeTempDir } from '../helpers/fixtures.js'

const inkOutput = join(dirname(createRequire(import.meta.url).resolve('ink')), 'output.js')

describe('GenerationalMap', () => {
  it('keeps what is still asked for and lets the rest go', () => {
    const m = new GenerationalMap<string, number>(3)
    m.set('band', 1)
    for (let frame = 0; frame < 50; frame++) {
      expect(m.get('band')).toBe(1)
      m.set(`dots ${frame}`, frame)
    }
    expect(m.get('dots 0')).toBeUndefined()
    expect(m.get('dots 49')).toBe(49)
    expect(m.size).toBeLessThanOrEqual(6)
  })
})

describe('lastingOutputCaches', () => {
  class Caches {
    widths = new Map<string, number>()
    blockWidths = new Map<string, number>()
    styledChars = new Map<string, unknown>()
    getStringWidth(text: string) {
      let w = this.widths.get(text)
      if (w === undefined) {
        w = text.length
        this.widths.set(text, w)
      }
      return w
    }
  }

  it('hands every frame the same caches, so a line drawn again is not tokenised again', () => {
    const a = lastingOutputCaches(Caches)
    const b = lastingOutputCaches(Caches)
    expect(a).toBe(b)
    expect(a.getStringWidth('abc')).toBe(3)
    expect(a.widths).toBeInstanceOf(GenerationalMap)
    expect(a.styledChars).toBeInstanceOf(GenerationalMap)
    expect(a.blockWidths).toBeInstanceOf(GenerationalMap)
  })
})

describe('patchInkOutput', () => {
  const source = readFileSync(inkOutput, 'utf8')

  it('points the installed Ink’s per-frame caches at the lasting ones', () => {
    const patched = patchInkOutput(source, '/x/lasting.ts')
    expect(patched).toContain("from '/x/lasting.ts'")
    expect(patched).toContain('caches = __forgeLastingCaches(OutputCaches)')
    expect(patched).not.toContain('caches = new OutputCaches()')
  })

  it('stops the build when Ink no longer reads as expected', () => {
    expect(() => patchInkOutput('export default class Output {}', '/x/lasting.ts')).toThrow(/ink/i)
  })

  it('draws the same frames through the patched Output, twice over', async () => {
    const dir = await makeTempDir()
    const lasting = join(dir, 'lasting.mjs')
    writeFileSync(
      lasting,
      `export function lastingOutputCaches(C) { return (globalThis.__lasting ??= new C()) }`,
    )
    // Beside Ink's own file, so its imports resolve as they do in the bundle.
    const patchedPath = join(dirname(inkOutput), `.output-patched-${process.pid}.mjs`)
    writeFileSync(patchedPath, patchInkOutput(source, pathToFileURL(lasting).href))
    try {
      const { default: Patched } = await import(pathToFileURL(patchedPath).href)
      const { default: Plain } = await import(pathToFileURL(inkOutput).href)
      const draw = (O: new (o: { width: number; height: number }) => unknown) => {
        const o = O as unknown as new (opts: {
          width: number
          height: number
        }) => {
          write: (x: number, y: number, t: string, o: { transformers: [] }) => void
          get: () => { output: string }
        }
        const out = new o({ width: 12, height: 2 })
        out.write(0, 0, '\u001b[38;2;1;2;3m╱╱\u001b[39m ok', { transformers: [] })
        out.write(2, 1, '\u001b[1mFORGE\u001b[22m', { transformers: [] })
        return out.get().output
      }
      const first = draw(Patched)
      expect(first).toBe(draw(Plain))
      expect(draw(Patched)).toBe(first)
    } finally {
      const { rmSync } = await import('node:fs')
      rmSync(patchedPath, { force: true })
    }
  })
})
