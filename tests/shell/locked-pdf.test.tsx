import { copyFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { render } from 'ink-testing-library'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { convertAction } from '../../src/core/actions/convert.js'
import type { DocumentInfo } from '../../src/core/types.js'
import { App } from '../../src/shell/App.js'
import { PdfFlow } from '../../src/shell/flows/pdf.js'
import { addToStage, emptyStage } from '../../src/shell/stage.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { unpaint } from '../helpers/unpaint.js'

const LOCKED = fileURLToPath(new URL('../fixtures/locked-hunter2.pdf', import.meta.url))

const locked: DocumentInfo = {
  kind: 'document',
  path: '/docs/locked.pdf',
  format: 'pdf',
  bytes: 1000,
  pages: 3,
  encrypted: true,
}

const ESC = String.fromCharCode(27)
const ENTER = String.fromCharCode(13)
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching SGR escapes is the point
const ANSI = /\u001b\[[0-9;]*m/g
const plain = (frame: string | undefined) => unpaint((frame ?? '').replace(ANSI, ''))

async function waitFor(
  lastFrame: () => string | undefined,
  predicate: (frame: string) => boolean,
  ceilingMs = 10_000,
): Promise<string> {
  const start = Date.now()
  for (;;) {
    const frame = plain(lastFrame())
    if (predicate(frame) || Date.now() - start > ceilingMs) return frame
    await settle(30)
  }
}

// QA 05 #1: a locked PDF was offered everything, and every route failed at
// the very end with a CLI command.
describe('a locked PDF offers only what works on it', () => {
  it('converts only to the formats its pages render to', () => {
    const [target] = convertAction.options([locked], {}, DEFAULT_PREFERENCES)
    if (target?.kind !== 'select') throw new Error('expected a select')
    expect(target.choices.map((c) => c.value).sort()).toEqual(['jpeg', 'png'])
  })

  it('dims every page operation and Compress in the /pdf hub, Convert stays', () => {
    const stage = addToStage(emptyStage(), [locked], [])
    const { lastFrame } = render(
      createElement(PdfFlow, {
        stage,
        width: 80,
        height: 24,
        onDone: () => {},
        onCancel: () => {},
      } as never),
    )
    const out = plain(lastFrame())
    for (const label of ['Split', 'Extract', 'Delete', 'Rotate', 'Compress']) {
      expect(out).toMatch(new RegExp(`${label} +password-protected`))
    }
    expect(out).not.toMatch(/Convert +password-protected/)
  })

  it('opens the hub on Convert, the one row that works', async () => {
    const stage = addToStage(emptyStage(), [locked], [])
    const onHandoff = vi.fn()
    const { stdin } = render(
      createElement(PdfFlow, {
        stage,
        width: 80,
        height: 24,
        onDone: () => {},
        onCancel: () => {},
        onHandoff,
      } as never),
    )
    await settle()
    stdin.write(ENTER)
    await settle()
    expect(onHandoff).toHaveBeenCalledWith('convert')
  })
})

describe('the app asks for a locked PDF’s password first', () => {
  it('asks before anything else, refuses a wrong one, then converts with the right one', async () => {
    const dir = await makeTempDir()
    const file = join(dir, 'locked.pdf')
    await copyFile(LOCKED, file)
    const { stdin, lastFrame } = render(
      createElement(App, {
        initialWidth: 100,
        initialHeight: 30,
        prefs: { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir },
      } as never),
    )
    const reach = async (text: string | RegExp) => {
      const f = await waitFor(lastFrame, (x) =>
        typeof text === 'string' ? x.includes(text) : text.test(x),
      )
      await settle(100)
      return f
    }

    stdin.write(file)
    await settle(250)
    stdin.write(ENTER)
    const asked = await reach(/^ {2}Password +locked\.pdf/m)
    expect(asked).toMatch(/^ {2}Password +locked\.pdf/m)
    expect(asked).not.toContain('Convert to')

    stdin.write('nope')
    await settle()
    expect(plain(lastFrame())).toContain('••••')
    expect(plain(lastFrame())).not.toContain('nope')
    stdin.write(ENTER)
    const refused = await reach('Wrong password')
    expect(refused).toMatch(/Wrong password {3}That password didn't open it\./)

    stdin.write('hunter2')
    await settle()
    expect(plain(lastFrame())).not.toContain('hunter2')
    stdin.write(ENTER)
    const targets = await reach('Convert to')
    expect(targets).toContain('JPEG')
    expect(targets).toContain('PNG')
    expect(targets).not.toContain('DOCX')
    expect(targets).not.toContain('Word')

    stdin.write(ENTER) // JPEG → pages
    await reach('All pages')
    stdin.write(ENTER) // all → resolution
    await reach('Resolution')
    stdin.write(ENTER) // 150 → quality
    await reach('Quality')
    stdin.write(ENTER) // → Save as
    await reach('Save as')
    stdin.write(ENTER)
    await waitFor(lastFrame, (f) => f.includes('Drop a file here') || f.includes('failed'), 20_000)
    const written = (await readdir(dir)).filter((f) => f !== 'locked.pdf').sort()
    expect(written).toEqual(['locked-1.jpg', 'locked-2.jpg', 'locked-3.jpg'])
    expect(plain(lastFrame())).not.toContain('hunter2')
  }, 40_000)

  it('esc on the password goes back, as esc on Convert to does', async () => {
    const dir = await makeTempDir()
    const file = join(dir, 'locked.pdf')
    await copyFile(LOCKED, file)
    const { stdin, lastFrame } = render(
      createElement(App, {
        initialWidth: 100,
        initialHeight: 30,
        prefs: { ...DEFAULT_PREFERENCES, theme: 'dark' as const, defaultOutput: dir },
      } as never),
    )
    stdin.write(file)
    await settle(250)
    stdin.write(ENTER)
    expect(await waitFor(lastFrame, (f) => /^ {2}Password/m.test(f))).toMatch(/^ {2}Password/m)
    await settle(100)
    stdin.write(ESC)
    const back = await waitFor(lastFrame, (f) => !/^ {2}Password/m.test(f))
    expect(back).not.toMatch(/^ {2}Password/m)
  }, 20_000)
})
