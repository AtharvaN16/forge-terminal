import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import AdmZip from 'adm-zip'
import { afterEach, describe, expect, it } from 'vitest'
import { isForgeError } from '../../src/core/errors.js'
import { markdownHtml, markdownText } from '../../src/core/transcribe/output.js'
import { pageHtml, pageMarkdown, pagePlain, pageText } from '../../src/core/transcribe/page-text.js'
import { extractPdfText } from '../../src/engines/pdfium.js'
import {
  probeSound,
  type ReadEvent,
  renderPages,
  renderTranscript,
  runRead,
  runTranscribe,
  transcribeStatus,
} from '../../src/engines/transcribe.js'
import { fakeTranscribeHelper } from '../helpers/fake-transcribe.js'
import { makeReportPdf, makeTempDir } from '../helpers/fixtures.js'

const saved = process.env.FORGE_TRANSCRIBE_HELPER
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_TRANSCRIBE_HELPER
  else process.env.FORGE_TRANSCRIBE_HELPER = saved
})
const use = (path: string) => {
  process.env.FORGE_TRANSCRIBE_HELPER = path
}

describe('transcribeStatus', () => {
  it('reports what the helper says the Mac can do', async () => {
    use(
      (
        await fakeTranscribeHelper({
          status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off' }] },
        })
      ).path,
    )
    expect(await transcribeStatus()).toEqual({
      speech: true,
      hears: 'apple',
      locale: 'en_US',
      notes: 'off',
      read: false,
    })
  })

  it('says whether it reads text: only when the helper says so (spec 2026-10-23 §5.1)', async () => {
    use(
      (
        await fakeTranscribeHelper({
          status: {
            lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off', read: true }],
          },
        })
      ).path,
    )
    expect((await transcribeStatus())?.read).toBe(true)
  })

  it('is undefined when the helper cannot even say (an untested Intel slice that will not start)', async () => {
    use(
      (
        await fakeTranscribeHelper({
          status: { lines: [{ ok: false, code: 'crash', message: 'dyld' }], exit: 1 },
        })
      ).path,
    )
    expect(await transcribeStatus()).toBeUndefined()
  })

  it('is undefined when there is no helper', async () => {
    use(join(await makeTempDir(), 'missing'))
    expect(await transcribeStatus()).toBeUndefined()
  })
})

describe('probeSound', () => {
  it('returns the length of the sound', async () => {
    use(
      (
        await fakeTranscribeHelper({
          probe: { lines: [{ ok: true, seconds: 3716.8, sound: true }] },
        })
      ).path,
    )
    expect(await probeSound('/tmp/talk.mp4')).toEqual({ seconds: 3716.8 })
  })

  it('refuses a file with no sound', async () => {
    use(
      (
        await fakeTranscribeHelper({
          probe: { lines: [{ ok: false, code: 'no-sound', message: 'It has no sound.' }], exit: 1 },
        })
      ).path,
    )
    const error = await probeSound('/tmp/silent.mp4').catch((e: unknown) => e)
    expect(isForgeError(error) && error.code).toBe('no-sound')
  })

  it('refuses a file the helper cannot read', async () => {
    use(
      (
        await fakeTranscribeHelper({
          probe: {
            lines: [{ ok: false, code: 'unreadable', message: 'This file cannot be read.' }],
            exit: 1,
          },
        })
      ).path,
    )
    const error = await probeSound('/tmp/talk.mkv').catch((e: unknown) => e)
    expect(isForgeError(error) && error.code).toBe('unsupported-source')
  })
})

describe('runTranscribe', () => {
  const result = {
    ok: true,
    locale: 'en_US',
    seconds: 19,
    segments: [{ start: 1, end: 3.5, text: 'Here we are.' }],
    notes: {
      summary: 'A zoo.',
      parts: [{ start: 1, heading: 'Elephants', points: ['Trunks.'], refused: false }],
    },
  }

  it('passes progress on as it comes, then returns the transcript and notes', async () => {
    const fake = await fakeTranscribeHelper({
      run: {
        lines: [
          { event: 'model', fraction: 0.5 },
          { event: 'heard', seconds: 3.5, of: 19 },
          { event: 'notes', part: 1, of: 1 },
          result,
        ],
      },
    })
    use(fake.path)
    const events: unknown[] = []
    const out = await runTranscribe('/tmp/zoo.m4a', {
      notes: true,
      locale: 'en-US',
      onEvent: (e) => events.push(e),
    })
    expect(events).toEqual([
      { kind: 'model', fraction: 0.5 },
      { kind: 'heard', seconds: 3.5, of: 19 },
      { kind: 'notes', part: 1, of: 1 },
    ])
    expect(out).toEqual({
      locale: 'en_US',
      seconds: 19,
      segments: result.segments,
      notes: result.notes,
    })
    expect(JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8'))).toEqual([
      'run',
      '/tmp/zoo.m4a',
      '--locale',
      'en-US',
      '--notes',
    ])
  })

  it('refuses a recording with no speech, whatever summary the helper made up (QA 09 #1)', async () => {
    // A tone or silence: no words, yet an older helper still asked for a summary of nothing.
    for (const segments of [[], [{ start: 0, end: 1, text: '   ' }]]) {
      use(
        (
          await fakeTranscribeHelper({
            run: {
              lines: [
                {
                  ...result,
                  seconds: 3,
                  segments,
                  notes: { summary: 'The talk discusses collaboration.', parts: [] },
                },
              ],
            },
          })
        ).path,
      )
      const e = await runTranscribe('/tmp/tone.wav', { notes: true }).catch((x: unknown) => x)
      expect(isForgeError(e) && e.code).toBe('no-speech')
      expect(isForgeError(e) && e.detail).toBe('No speech found in tone.wav.')
    }
  })

  it('asks for no notes and no language unless given', async () => {
    const fake = await fakeTranscribeHelper({ run: { lines: [{ ...result, notes: undefined }] } })
    use(fake.path)
    const out = await runTranscribe('/tmp/zoo.m4a', { notes: false })
    expect(out.notes).toBeUndefined()
    expect(JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8'))).toEqual([
      'run',
      '/tmp/zoo.m4a',
    ])
  })

  it('stops the helper when asked to', async () => {
    use(
      (
        await fakeTranscribeHelper({
          run: { lines: [{ event: 'heard', seconds: 1, of: 19 }], hang: true },
        })
      ).path,
    )
    const stop = new AbortController()
    const running = runTranscribe('/tmp/zoo.m4a', {
      notes: false,
      signal: stop.signal,
      onEvent: () => stop.abort(new Error('stopped')),
    })
    await expect(running).rejects.toThrow('stopped')
  })

  it('refuses a language the recogniser does not know', async () => {
    use(
      (
        await fakeTranscribeHelper({
          run: {
            lines: [{ ok: false, code: 'locale', message: 'Not supported: xx-YY.' }],
            exit: 1,
          },
        })
      ).path,
    )
    const error = await runTranscribe('/tmp/zoo.m4a', { notes: false, locale: 'xx-YY' }).catch(
      (e: unknown) => e,
    )
    expect(isForgeError(error) && error.code).toBe('language-unsupported')
  })

  it('names this machine’s own language when none was asked for', async () => {
    use(
      (
        await fakeTranscribeHelper({
          run: { lines: [{ ok: false, code: 'locale', message: 'Not supported.' }], exit: 1 },
        })
      ).path,
    )
    const error = await runTranscribe('/tmp/zoo.m4a', { notes: false }).catch((e: unknown) => e)
    const machine =
      process.platform === 'win32' ? 'PC' : process.platform === 'darwin' ? 'Mac' : 'computer'
    expect(isForgeError(error) && error.detail).toContain(`this ${machine}'s language`)
  })
})

describe('renderTranscript', () => {
  const MD = '# Tea talk\n\nAbout tea.\n\n## Notes\n\n- Tea first.\n'

  it('gives the Markdown itself for .md, and its words for text, without the helper', async () => {
    use(join(await makeTempDir(), 'missing'))
    expect((await renderTranscript(MD, 'md')).toString('utf8')).toBe(MD)
    expect((await renderTranscript(MD, 'txt')).toString('utf8')).toBe(markdownText(MD))
  })

  it('has the helper set the HTML as Word, and returns what it wrote', async () => {
    const fake = await fakeTranscribeHelper({
      status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off' }] },
      render: { lines: [{ ok: true }], echo: { from: 1, to: 2, prefix: 'docx:' } },
    })
    use(fake.path)
    const bytes = await renderTranscript(MD, 'docx')
    expect(bytes.toString('utf8')).toBe(`docx:${markdownHtml(MD)}`)
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv[0]).toBe('render')
    expect(argv.slice(3)).toEqual(['--as', 'docx'])
    // Its scratch files are gone once the bytes are read.
    expect(existsSync(argv[1] ?? '')).toBe(false)
    expect(existsSync(argv[2] ?? '')).toBe(false)
  })

  it('asks for a PDF the same way', async () => {
    const fake = await fakeTranscribeHelper({
      status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off' }] },
      render: { lines: [{ ok: true }], echo: { from: 1, to: 2, prefix: 'pdf:' } },
    })
    use(fake.path)
    expect((await renderTranscript(MD, 'pdf')).toString('utf8').startsWith('pdf:')).toBe(true)
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv.slice(3)).toEqual(['--as', 'pdf'])
  })

  it('fails as a ForgeError when the helper cannot write it', async () => {
    use(
      (
        await fakeTranscribeHelper({
          status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off' }] },
          render: { lines: [{ ok: false, code: 'render', message: 'no' }], exit: 1 },
        })
      ).path,
    )
    const e = await renderTranscript(MD, 'pdf').catch((x: unknown) => x)
    expect(isForgeError(e)).toBe(true)
  })

  it("writes Word itself where Apple's helper is not, from the same Markdown", async () => {
    use(join(await makeTempDir(), 'missing'))
    const bytes = await renderTranscript(MD, 'docx')
    const xml = new AdmZip(bytes).readAsText('word/document.xml')
    expect(xml).toContain('Heading1')
  })

  it("writes PDF itself where Apple's helper is not, with the transcript's words", async () => {
    use(join(await makeTempDir(), 'missing'))
    const bytes = await renderTranscript(MD, 'pdf')
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const [page] = await extractPdfText(bytes)
    expect(page).toContain('Tea talk')
    expect(page).toContain('About tea.')
    expect(page).toContain('Tea first.')
  })

  it('writes PDF itself on a Mac whose helper is there but cannot answer (before macOS 26)', async () => {
    // No `status` answer: the helper cannot run here, so it is not asked to render either.
    const fake = await fakeTranscribeHelper({
      render: { lines: [{ ok: true }], echo: { from: 1, to: 2, prefix: 'pdf:' } },
    })
    use(fake.path)
    const bytes = await renderTranscript(MD, 'pdf')
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(existsSync(join(fake.dir, 'argv.json'))).toBe(true)
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv[0]).toBe('status')
  })
})

/** What `read` printed for the spike page (tests/fixtures/README.md, `read/`). */
const DOC = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'read', 'doc.json'), 'utf8'),
) as { ok: true; pages: object[] }

/** Apple's reader saying it reads, as macOS 26's does. */
const READS = { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off', read: true }] }

describe('runRead', () => {
  it('passes the pages on as they are read, then returns what Vision saw', async () => {
    const fake = await fakeTranscribeHelper({
      status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off', read: true }] },
      read: {
        lines: [
          { event: 'page', page: 1, of: 2 },
          { event: 'page', page: 2, of: 2 },
          { ok: true, pages: [...DOC.pages, { blocks: [] }] },
        ],
      },
    })
    use(fake.path)
    const events: ReadEvent[] = []
    const pages = await runRead('/tmp/scan.pdf', { onEvent: (e) => events.push(e) })
    expect(events).toEqual([
      { kind: 'page', page: 1, of: 2 },
      { kind: 'page', page: 2, of: 2 },
    ])
    expect(pages).toHaveLength(2)
    expect(pageMarkdown(pageText(pages))).toContain('# Quarterly Field Report')
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv).toEqual(['read', '/tmp/scan.pdf'])
  })

  it('reads a digital PDF from its own text, keeping its table, and asks Vision nothing (QA 05 #7)', async () => {
    const fake = await fakeTranscribeHelper({ status: READS, read: { lines: [DOC] } })
    use(fake.path)
    const pdf = await makeReportPdf(await makeTempDir(), 'report.pdf')
    const md = pageMarkdown(pageText(await runRead(pdf)))
    expect(md).toBe(
      [
        '# Quarterly Field Report',
        '',
        '## Water levels',
        '',
        'The river rose this spring, well above the line of the last ten years, and stayed there until June.',
        '',
        '| Item | Qty | Price |',
        '| --- | --- | --- |',
        '| Elbow joint | 8 | £50.40 |',
        '| Solder | 1 | £1.15 |',
        '| Labour | 3 | £135.00 |',
        '',
        'Contact the office:',
        '',
        '- By phone',
        '- By post',
        '',
      ].join('\n'),
    )
    // Not even started: no reader to load, so no first-use wait (QA 07 #4).
    expect(existsSync(join(fake.dir, 'calls.log'))).toBe(false)
  })

  it('sends Vision only the pages with no text of their own: a scan', async () => {
    const fake = await fakeTranscribeHelper({
      status: READS,
      read: { lines: [{ event: 'page', page: 2, of: 2 }, DOC] },
    })
    use(fake.path)
    const pdf = await makeReportPdf(await makeTempDir(), 'mixed.pdf', { scan: true })
    const events: ReadEvent[] = []
    const pages = await runRead(pdf, { onEvent: (e) => events.push(e) })
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv).toEqual(['read', pdf, '--pages', '2'])
    expect(events).toEqual([{ kind: 'page', page: 2, of: 2 }])
    expect(pages).toHaveLength(2)
    expect(pageMarkdown(pageText(pages.slice(0, 1)))).toContain('| Elbow joint | 8 | £50.40 |')
    expect(pages[1]).toEqual(DOC.pages[0])
  })

  it('pins the language when one is given', async () => {
    const fake = await fakeTranscribeHelper({ status: READS, read: { lines: [DOC] } })
    use(fake.path)
    await runRead('/tmp/shot.png', { language: 'ja' })
    const argv = JSON.parse(await readFile(join(fake.dir, 'argv.json'), 'utf8')) as string[]
    expect(argv).toEqual(['read', '/tmp/shot.png', '--language', 'ja'])
  })

  it('refuses a file the helper cannot open', async () => {
    use(
      (
        await fakeTranscribeHelper({
          status: READS,
          read: {
            lines: [{ ok: false, code: 'unreadable', message: 'This file cannot be read.' }],
            exit: 1,
          },
        })
      ).path,
    )
    const error = await runRead('/tmp/odd.png').catch((e: unknown) => e)
    expect(isForgeError(error) && error.code).toBe('unsupported-source')
  })

  it('says reading text is unavailable when there is no helper', async () => {
    use(join(await makeTempDir(), 'missing'))
    const error = await runRead('/tmp/shot.png').catch((e: unknown) => e)
    expect(isForgeError(error) && error.code).toBe('read-unavailable')
  })
})

describe('renderPages', () => {
  const doc = pageText(DOC.pages as Parameters<typeof pageText>[0])

  it('gives the Markdown for .md and the bare words for text, without the helper', async () => {
    use(join(await makeTempDir(), 'missing'))
    expect((await renderPages(doc, 'md', 'shot.png')).toString('utf8')).toBe(pageMarkdown(doc))
    expect((await renderPages(doc, 'txt', 'shot.png')).toString('utf8')).toBe(pagePlain(doc))
  })

  it('writes Word itself, with real headings and a real table (AppKit drops tables)', async () => {
    use(join(await makeTempDir(), 'missing'))
    const bytes = await renderPages(doc, 'docx', 'shot.png')
    const xml = new AdmZip(bytes).readAsText('word/document.xml')
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>')
    expect(xml).toContain('<w:pStyle w:val="Heading2"/>')
    expect(xml).toContain('<w:tbl>')
    expect(xml).toContain('Quarterly Field Report')
    expect(xml).toContain('1,240')
  })

  it('has the helper set its HTML as a PDF, where it runs', async () => {
    const fake = await fakeTranscribeHelper({
      status: { lines: [{ ok: true, speech: true, locale: 'en_US', notes: 'off' }] },
      render: { lines: [{ ok: true }], echo: { from: 1, to: 2, prefix: 'pdf:' } },
    })
    use(fake.path)
    const bytes = await renderPages(doc, 'pdf', 'shot.png')
    expect(bytes.toString('utf8')).toBe(`pdf:${pageHtml(doc, 'shot.png')}`)
  })

  it("writes the PDF itself where Apple's helper is not: headings, text and the table", async () => {
    use(join(await makeTempDir(), 'missing'))
    const bytes = await renderPages(doc, 'pdf', 'shot.png')
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const text = (await extractPdfText(bytes)).join('\n')
    expect(text).toContain('Quarterly Field Report')
    expect(text).toContain('1,240')
  })
})

describe('Word, in any language', () => {
  const xmlOf = async (doc: Parameters<typeof renderPages>[0], lang?: string) => {
    use(join(await makeTempDir(), 'missing'))
    const bytes = await renderPages(doc, 'docx', 'x.png', lang ? { lang } : {})
    return new AdmZip(bytes).readAsText('word/document.xml')
  }
  const para = (text: string) => [[{ kind: 'paragraph' as const, text }]]

  it('is the same plain runs for English: no font hint, no language, no direction', async () => {
    const xml = await xmlOf(para('Plain English text.'))
    for (const mark of ['w:hint', 'w:lang', 'w:bidi', '<w:rtl']) expect(xml).not.toContain(mark)
  })

  it('marks Japanese as East Asian, with its language, so Word does not draw boxes or Chinese forms', async () => {
    const xml = await xmlOf(para('Hello 日本語のテスト'))
    expect(xml).toContain('w:hint="eastAsia"')
    expect(xml).toContain('<w:lang w:eastAsia="ja-JP"/>')
    // The English before it is a run of its own, unmarked.
    expect(xml).toMatch(/<w:t xml:space="preserve">Hello <\/w:t>/)
  })

  it('takes the language the speech was in for Han characters', async () => {
    expect(await xmlOf(para('漢字'), 'zh_TW')).toContain('w:eastAsia="zh-TW"')
    expect(await xmlOf(para('漢字'))).toContain('w:eastAsia="zh-CN"')
    expect(await xmlOf(para('漢字'), 'ja_JP')).toContain('w:eastAsia="ja-JP"')
  })

  it('sets Arabic as a right-to-left paragraph of complex-script, right-to-left runs', async () => {
    const xml = await xmlOf(para('مرحبا بالعالم'))
    expect(xml).toContain('<w:bidi/>')
    expect(xml).toContain('<w:rtl/>')
    expect(xml).toContain('w:hint="cs"')
    expect(xml).toContain('<w:lang w:bidi="ar-SA"/>')
  })

  it('does the same for a Hebrew cell, bold in the header row, and a heading', async () => {
    const xml = await xmlOf([
      [
        { kind: 'heading', level: 1, text: 'שלום' },
        {
          kind: 'table',
          rows: [
            ['שלום', 'עולם'],
            ['a', 'b'],
          ],
        },
      ],
    ])
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>')
    expect(xml).toContain('<w:bCs/>')
    expect(xml.match(/<w:bidi\/>/g)?.length).toBeGreaterThanOrEqual(3)
    expect(xml).toContain('<w:lang w:bidi="he-IL"/>')
  })

  it('leaves a left-to-right paragraph with a little Hebrew in it left to right', async () => {
    const xml = await xmlOf(para('hello שלום world'))
    expect(xml).not.toContain('<w:bidi/>')
    expect(xml).toContain('<w:rtl/>')
  })

  it('writes a transcript in the language it was spoken in', async () => {
    use(join(await makeTempDir(), 'missing'))
    const md = '# 会議\n\n日本語のテスト\n'
    const xml = new AdmZip(await renderTranscript(md, 'docx', { lang: 'ja_JP' })).readAsText(
      'word/document.xml',
    )
    expect(xml).toContain('<w:lang w:eastAsia="ja-JP"/>')
  })
})
