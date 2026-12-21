import { describe, expect, it } from 'vitest'
import { pageMarkdown, pageText } from '../../src/core/transcribe/page-text.js'
import { type LayerChar, type LayerPage, layerPage } from '../../src/core/transcribe/text-layer.js'

/**
 * A page's text layer as pdfium reports it: each character with its loose
 * box (left, top, right, bottom, in points from the bottom-left), a line
 * break pdfium made up between lines. Characters are half as wide as tall.
 */
const W = 600
const H = 800
function run(text: string, x: number, top: number, size: number, rtl = false): LayerChar[] {
  const w = size / 2
  return [...text].map((char, i) => {
    const left = rtl ? x - (i + 1) * w : x + i * w
    return { char, box: [left, top, left + w, top - size] as const }
  })
}
/** One line: its runs, each `[text, x]`, with a gap pdfium spans with a made-up space. */
function line(cells: Array<[string, number]>, top: number, size = 12, rtl = false): LayerChar[] {
  return cells.flatMap(([text, x], i) => [
    ...(i > 0 ? [{ char: ' ' }] : []),
    ...run(text, x, top, size, rtl),
  ])
}
const page = (...lines: LayerChar[][]): LayerPage => ({
  width: W,
  height: H,
  chars: lines.flatMap((l, i) => [...(i > 0 ? [{ char: '\r' }, { char: '\n' }] : []), ...l]),
})
const md = (p: LayerPage) => {
  const read = layerPage(p)
  if (!read) throw new Error('no text layer')
  return pageMarkdown(pageText([read]))
}

describe('a PDF page read from its own text layer (QA 05 #7)', () => {
  it('joins lines into paragraphs and a hyphen broken at a line end', () => {
    expect(
      md(page(line([['The river was vis-', 50]], 700), line([['ited by many.', 50]], 686))),
    ).toBe('The river was visited by many.\n')
  })

  it('joins Chinese, Japanese and Thai lines with no space, Korean with one', () => {
    expect(md(page(line([['よくお読みくだ', 50]], 700), line([['さい。', 50]], 686)))).toBe(
      'よくお読みください。\n',
    )
    expect(md(page(line([['本契约的', 50]], 700), line([['各条件', 50]], 686)))).toBe(
      '本契约的各条件\n',
    )
    expect(md(page(line([['สวัสดี', 50]], 700), line([['ครับ', 50]], 686)))).toBe('สวัสดีครับ\n')
    expect(md(page(line([['계약을', 50]], 700), line([['읽으십시오', 50]], 686)))).toBe(
      '계약을 읽으십시오\n',
    )
  })

  it('takes a larger line for a heading, the largest for the title', () => {
    expect(
      md(
        page(
          line([['Spring report', 50]], 760, 28),
          line([['Water levels', 50]], 700, 18),
          line([['The river rose this year.', 50]], 670),
          line([['It rose again in May.', 50]], 656),
          line([['And once more in June.', 50]], 642),
        ),
      ),
    ).toBe(
      '# Spring report\n\n## Water levels\n\nThe river rose this year. It rose again in May. And once more in June.\n',
    )
  })

  it('keeps a table: rows whose cells line up in columns', () => {
    expect(
      md(
        page(
          line([['A paragraph above it.', 50]], 760),
          line(
            [
              ['Item', 50],
              ['Qty', 250],
              ['Price', 400],
            ],
            700,
          ),
          line(
            [
              ['Elbow joint', 50],
              ['8', 250],
              ['£50.40', 400],
            ],
            684,
          ),
          line(
            [
              ['Solder', 50],
              ['1', 250],
              ['£1.15', 400],
            ],
            668,
          ),
        ),
      ),
    ).toBe(
      [
        'A paragraph above it.',
        '',
        '| Item | Qty | Price |',
        '| --- | --- | --- |',
        '| Elbow joint | 8 | £50.40 |',
        '| Solder | 1 | £1.15 |',
        '',
      ].join('\n'),
    )
  })

  it('keeps a list, bullets and numbers', () => {
    expect(
      md(
        page(
          line([['• Tea', 50]], 760),
          line([['• Milk', 50]], 746),
          line([['Then:', 50]], 720),
          line([['1. Boil', 50]], 700),
          line([['2. Pour', 50]], 686),
        ),
      ),
    ).toBe('- Tea\n- Milk\n\nThen:\n\n1. Boil\n2. Pour\n')
  })

  it('keeps right-to-left text in the order it is read', () => {
    expect(md(page(line([['שלום עולם', 550]], 700, 12, true)))).toBe('שלום עולם\n')
  })

  it('has no usable layer on a blank page, a scan with hidden OCR text, or unmapped glyphs', () => {
    expect(layerPage(page())).toBeUndefined()
    const hidden = page(line([['Old OCR text', 50]], 700))
    expect(
      layerPage({ ...hidden, chars: hidden.chars.map((c) => ({ ...c, hidden: true })) }),
    ).toBeUndefined()
    expect(layerPage(page(line([[' ', 50]], 700)))).toBeUndefined()
  })
})
