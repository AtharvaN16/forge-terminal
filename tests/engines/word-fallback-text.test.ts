import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import mammoth from 'mammoth'
import { describe, expect, it } from 'vitest'
import { extractPdfText } from '../../src/engines/pdfium.js'
import { probe } from '../../src/engines/registry.js'
import {
  buildDocx,
  extractPlainText,
  layoutAsPdf,
  PAGE_BREAK,
  probe as probeWordDocument,
} from '../../src/engines/word.js'
import { fakeSystem, noFonts } from '../helpers/fake-fonts.js'
import { makeDoc, makeDocx, makeTempDir, makeTextPdf, pdfPageCount } from '../helpers/fixtures.js'

describe('extractPlainText', () => {
  it('pulls paragraphs out of a docx', async () => {
    const dir = await makeTempDir()
    const path = await makeDocx(dir, 'a.docx', ['First paragraph.', 'Second paragraph.'])
    const source = await probeWordDocument(path)
    if (source.kind !== 'document') throw new Error('expected a document')
    const paragraphs = await extractPlainText(source)
    expect(paragraphs).toContain('First paragraph.')
    expect(paragraphs).toContain('Second paragraph.')
  })

  it('pulls text out of a legacy doc', async (ctx) => {
    const dir = await makeTempDir()
    const path = await makeDoc(dir, 'a.doc', 'Legacy content here.')
    if (path === null) {
      ctx.skip('textutil unavailable — .doc fixture cannot be generated')
      return
    }
    const source = await probeWordDocument(path)
    if (source.kind !== 'document') throw new Error('expected a document')
    const paragraphs = await extractPlainText(source)
    expect(paragraphs.join(' ')).toContain('Legacy content here.')
  })

  it('separates pdf pages with a page-break marker', async () => {
    const dir = await makeTempDir()
    const path = await makeTextPdf(dir, 'a.pdf', ['Page one text.', 'Page two text.'])
    const source = await probe(path)
    if (source.kind !== 'document') throw new Error('expected a document')
    const paragraphs = await extractPlainText(source)
    const breakIndex = paragraphs.indexOf(PAGE_BREAK)
    expect(breakIndex).toBeGreaterThan(-1)
    expect(paragraphs.slice(0, breakIndex).join(' ')).toContain('Page one text.')
    expect(paragraphs.slice(breakIndex + 1).join(' ')).toContain('Page two text.')
  })
})

describe('layoutAsPdf', () => {
  it('produces a one-page pdf for short text', async () => {
    const dir = await makeTempDir()
    const bytes = await layoutAsPdf(['A short line of text.'])
    const path = join(dir, 'short.pdf')
    await writeFile(path, bytes)
    expect(await pdfPageCount(path)).toBe(1)
  })

  it('paginates long text across more than one page', async () => {
    const dir = await makeTempDir()
    const longParagraph = Array.from({ length: 1200 }, () => 'word').join(' ')
    const bytes = await layoutAsPdf([longParagraph])
    const path = join(dir, 'long.pdf')
    await writeFile(path, bytes)
    expect(await pdfPageCount(path)).toBeGreaterThan(1)
  })

  it('starts a new page at an explicit page-break marker', async () => {
    const dir = await makeTempDir()
    const bytes = await layoutAsPdf(['Page one.', PAGE_BREAK, 'Page two.'])
    const path = join(dir, 'two.pdf')
    await writeFile(path, bytes)
    expect(await pdfPageCount(path)).toBe(2)
  })

  it('produces a valid one-page pdf for an empty paragraph list', async () => {
    const dir = await makeTempDir()
    const bytes = await layoutAsPdf([])
    const path = join(dir, 'empty.pdf')
    await writeFile(path, bytes)
    expect(await pdfPageCount(path)).toBe(1)
  })

  it('keeps an oversized word rather than dropping it', async () => {
    const dir = await makeTempDir()
    // 96 'x's at 11 pt are wider than the 504 pt line: the word is broken
    // where the line ends, and every letter of it stays.
    const hugeWord = 'x'.repeat(96)
    const bytes = await layoutAsPdf([`${hugeWord} short`])
    const path = join(dir, 'oversized.pdf')
    await writeFile(path, bytes)
    expect(await pdfPageCount(path)).toBe(1)

    const text = (await extractPdfText(await readFile(path))).join('').replace(/\s+/g, '')
    expect(text).toContain(hugeWord)
  })
})

describe('layoutAsPdf: text beyond Latin-1 (QA: Word → PDF failed on it)', () => {
  const read = async (bytes: Uint8Array) =>
    (await extractPdfText(Buffer.from(bytes))).join('\n').replace(/\s+/g, ' ')

  it('sets Polish, Turkish, Greek and Cyrillic in its own font', async () => {
    const lines = ['Polish zażółć gęślą', 'Turkish ığüşöç İ', 'Greek αβγδ', 'Cyrillic привет']
    const text = await read(await layoutAsPdf(lines, { fonts: noFonts }))
    for (const line of lines) expect(text).toContain(line)
  })

  it("sets Chinese in the computer's font, per character, beside Latin", async () => {
    const fonts = fakeSystem({
      platform: 'win32',
      env: { WINDIR: 'C:\\Windows' },
      files: { 'C:\\Windows\\Fonts\\msyh.ttc': 'cjk-glyf.ttf' },
    })
    const text = await read(await layoutAsPdf(['Hello 中文 world'], { fonts }))
    expect(text).toContain('Hello 中文 world')
  })

  it('never fails the document over an emoji, Arabic, Hebrew or Hindi with no font for it', async () => {
    const bytes = await layoutAsPdf(['sunrise 🌅 here', 'مرحبا', 'שלום', 'हिन्दी', 'end'], {
      fonts: noFonts,
    })
    const text = await read(bytes)
    expect(text).toContain('sunrise')
    expect(text).toContain('end')
  })

  it.runIf(process.platform === 'darwin')(
    "on a Mac, an arrow, Chinese, Arabic and Hebrew come from the Mac's own fonts",
    async () => {
      const text = await read(await layoutAsPdf(['a → b', '中文', 'שלום', 'sun 🌅']))
      expect(text).toContain('a → b')
      expect(text).toContain('中文')
      expect(text).toContain('ש')
      expect(text).toContain('sun')
    },
  )

  it('drops control characters rather than failing', async () => {
    const text = await read(await layoutAsPdf(['a\u0001b\u0008c'], { fonts: noFonts }))
    expect(text).toContain('abc')
  })
})

describe('buildDocx', () => {
  it('writes well-formed XML when the text has control characters (QA: garbled-middle.pdf)', async () => {
    const buffer = await buildDocx(['a\u0001b\u0008c\u0010d\uFFFEe\uD800f', 'tab\there'])
    const xml = new AdmZip(buffer).readAsText('word/document.xml')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the characters XML 1.0 forbids
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/)
    const { value } = await mammoth.extractRawText({ buffer })
    expect(value).toContain('abcdef')
  })

  it('round-trips paragraph text through mammoth', async () => {
    const buffer = await buildDocx(['First paragraph.', 'Second paragraph.'])
    const { value } = await mammoth.extractRawText({ buffer })
    expect(value).toContain('First paragraph.')
    expect(value).toContain('Second paragraph.')
  })

  it('turns a PAGE_BREAK sentinel into a real page break', async () => {
    const buffer = await buildDocx(['Page one.', PAGE_BREAK, 'Page two.'])
    const zip = new AdmZip(buffer)
    const xml = zip.readAsText('word/document.xml')
    expect(xml).toContain('w:br')
    expect(xml).toContain('type="page"')
  })
})
