import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, PDFName, PDFRawStream, PDFRef, StandardFonts } from 'pdf-lib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { isForgeError } from '../../src/core/errors.js'
import { surveyDocument } from '../../src/core/pdf-compress.js'
import type { DocumentInfo, Job } from '../../src/core/types.js'
import { pdfEngine } from '../../src/engines/pdf.js'
import {
  editsLockedPdfs,
  joinLocks,
  type Lock,
  lockHelper,
  needsPasswordFor,
  openLocked,
  sealLocked,
} from '../../src/engines/pdf-lock.js'
import { unlocks } from '../../src/engines/pdfium.js'
import { probe } from '../../src/engines/registry.js'
import { makeMarkedPdf, makeTempDir, pdfPageMarks } from '../helpers/fixtures.js'

const OPENS: Lock = { open: true, owner: false, permissions: 0xff }
/** Opens without a password, prints only, and the owner's password is "owner9". */
const PRINT_ONLY: Lock = { open: false, owner: true, permissions: 0b11 }

async function doc(path: string): Promise<DocumentInfo> {
  const info = await probe(path)
  if (info.kind !== 'document') throw new Error('expected a document')
  return info
}

async function locked(path: string, password: string, lock: Lock): Promise<string> {
  await writeFile(path, await sealLocked(await readFile(path), password, lock, path))
  return path
}

async function failure(run: Promise<unknown>): Promise<{ code: string; hint?: string }> {
  try {
    await run
  } catch (e) {
    if (isForgeError(e)) return { code: e.code, ...(e.hint ? { hint: e.hint } : {}) }
    throw e
  }
  throw new Error('expected a refusal')
}

/** A locked file's pages as pdf-lib reads them once PDFKit has unlocked it. */
async function opened(path: string, password: string): Promise<PDFDocument> {
  const { bytes } = await openLocked(path, password, 'assembly')
  return PDFDocument.load(bytes)
}

describe('locked-PDF helper lookup', () => {
  it('is pinned by FORGE_PDF_LOCK_HELPER, and absent off a Mac', () => {
    expect(lockHelper('linux', {})).toBeUndefined()
    expect(lockHelper('darwin', { FORGE_PDF_LOCK_HELPER: '/no/such/helper' })).toBeUndefined()
    expect(lockHelper('darwin', { FORGE_PDF_LOCK_HELPER: '' })).toBeUndefined()
  })

  it('joins several locks into the strictest', () => {
    expect(joinLocks([])).toBeUndefined()
    expect(
      joinLocks([
        { open: false, owner: true, permissions: 0b1111 },
        { open: true, owner: false, permissions: 0b0111 },
      ]),
    ).toEqual({ open: true, owner: false, permissions: 0b0111 })
  })
})

describe('compress reads a colour space kept in an object of its own', () => {
  it('counts such a JPEG as one it can re-encode (as Quartz writes them)', async () => {
    const d = await PDFDocument.create()
    const jpeg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#3a7' },
    })
      .jpeg()
      .toBuffer()
    const image = await d.embedJpg(jpeg)
    d.addPage([200, 200]).drawImage(image, { x: 0, y: 0, width: 200, height: 200 })
    const saved = await PDFDocument.load(await d.save())
    const ref = saved.getPages()[0]?.node.Resources()?.lookup(PDFName.of('XObject'))
    const imageRef = (ref as unknown as { values: () => unknown[] }).values()[0] as PDFRef
    const stream = saved.context.lookup(imageRef)
    if (!(stream instanceof PDFRawStream)) throw new Error('expected an image stream')
    stream.dict.set(PDFName.of('ColorSpace'), saved.context.register(PDFName.of('DeviceRGB')))
    expect(stream.dict.get(PDFName.of('ColorSpace'))).toBeInstanceOf(PDFRef)
    expect(surveyDocument(saved).compressible).toBe(1)
  })
})

describe.skipIf(!editsLockedPdfs())('page operations on a locked PDF (Mac)', () => {
  it('rotates it and locks the result with the same password', async () => {
    const dir = await makeTempDir()
    const src = await locked(await makeMarkedPdf(dir, 'a.pdf', [1, 2, 3]), 'hunter2', OPENS)
    expect(await unlocks(src, '')).toBe(false)
    const out = join(dir, 'out.pdf')
    const job: Job = {
      op: 'rotate',
      sources: [await doc(src)],
      outputs: [out],
      turns: 1,
      password: 'hunter2',
    }
    await pdfEngine.run(job, () => {})
    expect(await unlocks(out, '')).toBe(false)
    expect(await unlocks(out, 'hunter2')).toBe(true)
    const back = await opened(out, 'hunter2')
    expect(back.getPages().map((p) => p.getRotation().angle)).toEqual([90, 90, 90])
    expect(await pdfPageMarks(out)).toEqual([1, 2, 3])
  })

  it('refuses a wrong password, and asks for a missing one', async () => {
    const dir = await makeTempDir()
    const src = await locked(await makeMarkedPdf(dir, 'a.pdf', [1, 2]), 'hunter2', OPENS)
    const base = {
      op: 'rotate' as const,
      sources: [await doc(src)] as [DocumentInfo],
      turns: 1 as const,
    }
    const wrong = await failure(
      pdfEngine.run({ ...base, outputs: [join(dir, 'w.pdf')], password: 'nope' }, () => {}),
    )
    expect(wrong.code).toBe('encrypted-source')
    expect(wrong.hint).toContain("didn't open it")
    const none = await failure(pdfEngine.run({ ...base, outputs: [join(dir, 'n.pdf')] }, () => {}))
    expect(none).toEqual({
      code: 'encrypted-source',
      hint: 'Enter password with --password-stdin.',
    })
  })

  it('takes the real password, not any: an AES-256 file PDFKit alone would open', async () => {
    const dir = await makeTempDir()
    const src = join(dir, 'aes.pdf')
    await copyFile(join(__dirname, '../fixtures/locked-hunter2.pdf'), src)
    const source = await doc(src)
    const job = (password: string, out: string): Job => ({
      op: 'delete',
      sources: [source],
      outputs: [join(dir, out)],
      pages: [0],
      password,
    })
    expect((await failure(pdfEngine.run(job('wrong', 'w.pdf'), () => {}))).code).toBe(
      'encrypted-source',
    )
    await pdfEngine.run(job('hunter2', 'ok.pdf'), () => {})
    expect(await unlocks(join(dir, 'ok.pdf'), 'hunter2')).toBe(true)
    expect(await unlocks(join(dir, 'ok.pdf'), '')).toBe(false)
    expect((await opened(join(dir, 'ok.pdf'), 'hunter2')).getPageCount()).toBe(2)
  })

  it('merges a locked PDF with an open one into one locked file', async () => {
    const dir = await makeTempDir()
    const a = await locked(await makeMarkedPdf(dir, 'a.pdf', [1, 2]), 'hunter2', OPENS)
    const b = await makeMarkedPdf(dir, 'b.pdf', [3])
    const out = join(dir, 'm.pdf')
    await pdfEngine.run(
      { op: 'merge', sources: [await doc(a), await doc(b)], outputs: [out], password: 'hunter2' },
      () => {},
    )
    expect(await unlocks(out, '')).toBe(false)
    expect(await pdfPageMarks(out)).toEqual([1, 2, 3])
  })

  it('splits it into parts that are each locked', async () => {
    const dir = await makeTempDir()
    const src = await locked(await makeMarkedPdf(dir, 'a.pdf', [1, 2, 3]), 'hunter2', OPENS)
    const outputs = [join(dir, '1.pdf'), join(dir, '2.pdf')]
    await pdfEngine.run(
      { op: 'split', sources: [await doc(src)], outputs, cuts: [0], password: 'hunter2' },
      () => {},
    )
    for (const out of outputs) expect(await unlocks(out, '')).toBe(false)
    expect(await pdfPageMarks(outputs[0] as string)).toEqual([1])
    expect(await pdfPageMarks(outputs[1] as string)).toEqual([2, 3])
  })

  it('keeps its form and bookmarks', async () => {
    const dir = await makeTempDir()
    const d = await PDFDocument.create()
    const font = await d.embedFont(StandardFonts.Helvetica)
    const pages = [1, 2].map((n) => {
      const p = d.addPage([300, 400])
      p.drawText(`PAGE ${n}`, { x: 20, y: 360, size: 20, font })
      return p
    })
    const field = d.getForm().createTextField('who')
    field.setText('Alice')
    field.addToPage(pages[0] as (typeof pages)[number], { x: 20, y: 200, width: 150, height: 24 })
    const root = d.context.nextRef()
    const one = d.context.register(
      d.context.obj({
        Title: 'Second',
        Parent: root,
        Dest: [(pages[1] as (typeof pages)[number]).ref, 'Fit'],
      }),
    )
    d.context.assign(root, d.context.obj({ Type: 'Outlines', First: one, Last: one, Count: 1 }))
    d.catalog.set(PDFName.of('Outlines'), root)
    const src = join(dir, 'form.pdf')
    await writeFile(src, await d.save())
    await locked(src, 'hunter2', OPENS)

    const out = join(dir, 'out.pdf')
    await pdfEngine.run(
      { op: 'rotate', sources: [await doc(src)], outputs: [out], turns: 2, password: 'hunter2' },
      () => {},
    )
    // The catalog's entries are not encrypted, only its strings and streams.
    const back = await PDFDocument.load(await readFile(out), { ignoreEncryption: true })
    expect(back.getForm().getFields()).toHaveLength(1)
    expect(back.catalog.has(PDFName.of('Outlines'))).toBe(true)
    expect(back.getPages().map((p) => p.getRotation().angle)).toEqual([180, 180])
  })

  it('a lock that forbids page changes: refused without the owner password, done with it', async () => {
    const dir = await makeTempDir()
    const src = await locked(await makeMarkedPdf(dir, 'a.pdf', [1, 2]), 'owner9', PRINT_ONLY)
    expect(await unlocks(src, '')).toBe(true)
    const source = await doc(src)
    const job = (out: string, password?: string): Job => ({
      op: 'rotate',
      sources: [source],
      outputs: [join(dir, out)],
      turns: 1,
      ...(password === undefined ? {} : { password }),
    })
    expect((await failure(pdfEngine.run(job('x.pdf'), () => {}))).code).toBe('pdf-lock-forbids')
    expect((await failure(pdfEngine.run(job('y.pdf', 'hunter2'), () => {}))).code).toBe(
      'pdf-lock-forbids',
    )
    await pdfEngine.run(job('ok.pdf', 'owner9'), () => {})
    const out = join(dir, 'ok.pdf')
    // Still opens freely, and still forbids page changes to anyone without "owner9".
    expect(await unlocks(out, '')).toBe(true)
    expect((await failure(openLocked(out, undefined, 'assembly'))).code).toBe('pdf-lock-forbids')
    expect((await openLocked(out, 'owner9', 'assembly')).lock?.owner).toBe(true)
  })

  it('says when a password is needed: to open, or for a change the lock forbids', async () => {
    const dir = await makeTempDir()
    const opens = await locked(await makeMarkedPdf(dir, 'a.pdf', [1]), 'hunter2', OPENS)
    const printOnly = await locked(await makeMarkedPdf(dir, 'b.pdf', [1]), 'owner9', PRINT_ONLY)
    const free = await locked(await makeMarkedPdf(dir, 'c.pdf', [1]), 'owner9', {
      open: false,
      owner: true,
      permissions: 0xff,
    })
    expect(await needsPasswordFor(opens, 'assembly')).toBe(true)
    expect(await needsPasswordFor(printOnly, 'assembly')).toBe(true)
    expect(await needsPasswordFor(printOnly, 'changes')).toBe(true)
    expect(await needsPasswordFor(free, 'assembly')).toBe(false)
  })

  it('compresses it and locks the smaller copy', async () => {
    const dir = await makeTempDir()
    const d = await PDFDocument.create()
    const noise = Buffer.alloc(600 * 600 * 3)
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24
    const jpeg = await sharp(noise, { raw: { width: 600, height: 600, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer()
    const image = await d.embedJpg(jpeg)
    d.addPage([300, 300]).drawImage(image, { x: 0, y: 0, width: 300, height: 300 })
    const src = join(dir, 'photo.pdf')
    await writeFile(src, await d.save())
    await locked(src, 'hunter2', OPENS)
    const source = await doc(src)
    const out = join(dir, 'small.pdf')
    await pdfEngine.run(
      {
        op: 'convert',
        sources: [source],
        outputs: [out],
        target: 'pdf',
        options: {
          background: '#ffffff',
          keepMetadata: false,
          quality: 50,
          compress: { dither: false },
          password: 'hunter2',
        },
      } as Job,
      () => {},
    )
    expect((await readFile(out)).length).toBeLessThan(source.bytes)
    expect(await unlocks(out, '')).toBe(false)
    expect(await unlocks(out, 'hunter2')).toBe(true)
  })
})
