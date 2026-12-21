import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFObject,
  type PDFPage,
  type PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { DocumentInfo, Job } from '../../src/core/types.js'
import { pdfEngine } from '../../src/engines/pdf.js'
import { probe } from '../../src/engines/registry.js'
import { makeTempDir } from '../helpers/fixtures.js'

/**
 * Five pages, a fillable field on page 1, and bookmarks: "One" → page 1,
 * "Three" → page 3 holding "Three a" → page 4, and "Five" → page 5.
 */
async function makeStructuredPdf(dir: string, name: string): Promise<string> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages: PDFPage[] = []
  for (let i = 1; i <= 5; i++) {
    const page = doc.addPage([300, 400])
    page.drawText(`PAGE ${i}`, { x: 20, y: 360, size: 20, font })
    pages.push(page)
  }
  const field = doc.getForm().createTextField(`${name}-who`)
  field.setText('Alice')
  field.addToPage(pages[0] as PDFPage, { x: 20, y: 200, width: 150, height: 24 })

  const ctx = doc.context
  const root = ctx.nextRef()
  const item = (
    title: string,
    page: number,
    parent: PDFRef,
    extra: Record<string, PDFObject> = {},
  ) =>
    ctx.obj({
      Title: PDFString.of(title),
      Parent: parent,
      Dest: [(pages[page - 1] as PDFPage).ref, PDFName.of('Fit')],
      ...extra,
    })
  const [one, three, threeA, five] = [ctx.nextRef(), ctx.nextRef(), ctx.nextRef(), ctx.nextRef()]
  ctx.assign(one, item('One', 1, root, { Next: three }))
  ctx.assign(
    three,
    item('Three', 3, root, {
      Prev: one,
      Next: five,
      First: threeA,
      Last: threeA,
      Count: ctx.obj(1),
    }),
  )
  ctx.assign(threeA, item('Three a', 4, three))
  ctx.assign(five, item('Five', 5, root, { Prev: three }))
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: one, Last: five, Count: ctx.obj(3) }))
  doc.catalog.set(PDFName.of('Outlines'), root)

  const path = join(dir, name)
  await writeFile(path, await doc.save())
  return path
}

async function doc(path: string): Promise<DocumentInfo> {
  const info = await probe(path)
  if (info.kind !== 'document') throw new Error('expected a document')
  return info
}

/** Each bookmark as "title→page", children indented by "  ". */
async function bookmarks(path: string): Promise<string[]> {
  const d = await PDFDocument.load(await readFile(path))
  const refs = d.getPages().map((p) => p.ref.toString())
  const lines: string[] = []
  const walk = (at: PDFObject | undefined, depth: number) => {
    while (at) {
      const it = d.context.lookup(at, PDFDict)
      const dest = it.lookup(PDFName.of('Dest'))
      const page =
        dest && 'get' in dest
          ? refs.indexOf(String((dest as { get(i: number): unknown }).get(0))) + 1
          : 0
      lines.push(
        `${'  '.repeat(depth)}${(it.lookup(PDFName.of('Title')) as PDFString).decodeText()}→${page || '-'}`,
      )
      walk(it.get(PDFName.of('First')), depth + 1)
      at = it.get(PDFName.of('Next'))
    }
  }
  const root = d.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict)
  walk(root?.get(PDFName.of('First')), 0)
  return lines
}

async function fields(path: string): Promise<string[]> {
  const d = await PDFDocument.load(await readFile(path))
  return d
    .getForm()
    .getFields()
    .map((f) => `${f.getName()}=${'getText' in f ? (f as { getText(): string }).getText() : ''}`)
}

describe('fields and bookmarks survive page operations', () => {
  it('extract keeps the bookmarks to the pages it keeps, renumbered, and the field on them', async () => {
    const dir = await makeTempDir()
    const src = await makeStructuredPdf(dir, 'a.pdf')
    const out = join(dir, 'out.pdf')
    const job: Job = {
      op: 'extract',
      sources: [await doc(src)],
      outputs: [out],
      pages: [0, 3],
      separate: false,
    }
    await pdfEngine.run(job, () => {})
    // "Three" stays: it holds "Three a", whose page is kept.
    expect(await bookmarks(out)).toEqual(['One→1', 'Three→-', '  Three a→2'])
    expect(await fields(out)).toEqual(['a.pdf-who=Alice'])
  })

  it('delete drops the bookmarks of the pages it drops, and the field with its page', async () => {
    const dir = await makeTempDir()
    const src = await makeStructuredPdf(dir, 'a.pdf')
    const out = join(dir, 'out.pdf')
    await pdfEngine.run(
      { op: 'delete', sources: [await doc(src)], outputs: [out], pages: [0] },
      () => {},
    )
    expect(await bookmarks(out)).toEqual(['Three→2', '  Three a→3', 'Five→4'])
    expect(await fields(out)).toEqual([])
  })

  it('split gives each part its own bookmarks and fields', async () => {
    const dir = await makeTempDir()
    const src = await makeStructuredPdf(dir, 'a.pdf')
    const outputs = [join(dir, '1.pdf'), join(dir, '2.pdf')]
    await pdfEngine.run({ op: 'split', sources: [await doc(src)], outputs, cuts: [2] }, () => {})
    // Cut after page 3: "Three" is in the first part, "Three a" in the second.
    expect(await bookmarks(outputs[0] as string)).toEqual(['One→1', 'Three→3'])
    expect(await fields(outputs[0] as string)).toEqual(['a.pdf-who=Alice'])
    expect(await bookmarks(outputs[1] as string)).toEqual(['Three→-', '  Three a→1', 'Five→2'])
    expect(await fields(outputs[1] as string)).toEqual([])
  })

  it("merge keeps both documents' bookmarks and fields, in order", async () => {
    const dir = await makeTempDir()
    const a = await makeStructuredPdf(dir, 'a.pdf')
    const b = await makeStructuredPdf(dir, 'b.pdf')
    const out = join(dir, 'out.pdf')
    await pdfEngine.run(
      { op: 'merge', sources: [await doc(a), await doc(b)], outputs: [out] },
      () => {},
    )
    expect(await bookmarks(out)).toEqual([
      'One→1',
      'Three→3',
      '  Three a→4',
      'Five→5',
      'One→6',
      'Three→8',
      '  Three a→9',
      'Five→10',
    ])
    expect(await fields(out)).toEqual(['a.pdf-who=Alice', 'b.pdf-who=Alice'])
  })
})
