import { readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import {
  makeDocx,
  makeJpeg,
  makeOrientedJpeg,
  makePdf,
  makePng,
  makeTempDir,
} from '../helpers/fixtures.js'

const pageSizes = async (path: string) => {
  const doc = await PDFDocument.load(await readFile(path))
  return doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])
}

// QA 05 #3: pictures into one PDF could not be done in one go — `--merge`
// refused images ("PDFs only").
describe('--merge on pictures', () => {
  it('makes one PDF, a page per picture, in the order given', async () => {
    const dir = await makeTempDir()
    const png = await makePng(dir, 'b.png') // 40×20
    const jpg = await makeJpeg(dir, 'a.jpg')
    const result = await execute(parseArgs([png, jpg, '--merge']))
    expect(result.stderr).toEqual([])
    expect(result.exitCode).toBe(0)
    const merged = join(dir, `${basename(dir)}-merged.pdf`)
    const sizes = await pageSizes(merged)
    expect(sizes).toHaveLength(2)
    expect(sizes[0]).toEqual([40, 20])
    // No per-picture PDFs left behind: the pictures go straight in.
    expect((await readdir(dir)).filter((f) => f.endsWith('.pdf'))).toEqual([basename(merged)])
  })

  // makeOrientedJpeg stores 40×80 tagged orientation 6: upright it is 80×40.
  it('stands a sideways phone photo upright (invariant 4)', async () => {
    const dir = await makeTempDir()
    const turned = await makeOrientedJpeg(dir, 'turned.jpg', 6)
    const png = await makePng(dir, 'b.png')
    expect((await execute(parseArgs([turned, png, '--merge']))).exitCode).toBe(0)
    const [first] = await pageSizes(join(dir, `${basename(dir)}-merged.pdf`))
    const [w = 0, h = 0] = first ?? []
    expect(w).toBeGreaterThan(h)
  })

  it('takes PDFs and pictures together', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'a.pdf', 3)
    const png = await makePng(dir, 'b.png')
    expect((await execute(parseArgs([pdf, png, '--merge']))).exitCode).toBe(0)
    expect(await pageSizes(join(dir, `${basename(dir)}-merged.pdf`))).toHaveLength(4)
  })

  it('still refuses what is neither, and says what it takes', async () => {
    const dir = await makeTempDir()
    const docx = await makeDocx(dir, 'a.docx')
    const png = await makePng(dir, 'b.png')
    const out = await execute(parseArgs([docx, png, '--merge']))
    expect(out.exitCode).toBe(1)
    expect(out.stderr.join('\n')).toContain('PDFs and images only')
  })
})
