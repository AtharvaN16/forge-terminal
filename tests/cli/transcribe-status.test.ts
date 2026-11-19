import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { fakeTranscribeHelper } from '../helpers/fake-transcribe.js'
import { makePdf, makePng, makeTempDir } from '../helpers/fixtures.js'
import { pinPlatform } from '../helpers/platform.js'

pinPlatform('darwin')

/** The first bytes of an MP4: what `sniffKind` reads it by. */
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0])
const DOC = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'read', 'doc.json'), 'utf8'),
) as { ok: true; pages: unknown[] }

const saved = process.env.FORGE_TRANSCRIBE_HELPER
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_TRANSCRIBE_HELPER
  else process.env.FORGE_TRANSCRIBE_HELPER = saved
})

async function helper(answers: Parameters<typeof fakeTranscribeHelper>[0]) {
  const fake = await fakeTranscribeHelper({
    status: {
      lines: [{ ok: true, speech: true, read: true, locale: 'en_US', notes: 'available' }],
    },
    ...answers,
  })
  process.env.FORGE_TRANSCRIBE_HELPER = fake.path
}

/**
 * QA 07 #4: reading text sat silent for minutes while macOS compiled its model.
 * The status is said as the work starts, then each fact as it comes: never a number made up.
 */
describe('forge transcribe says what it is doing, for a person at a terminal', () => {
  it('says it is reading text before the helper has said anything (a picture has no pages to count)', async () => {
    await helper({ read: { lines: [DOC] } })
    const png = await makePng(await makeTempDir(), 'shot.png')
    const seen: [string, string][] = []
    const result = await execute(parseArgs(['transcribe', png]), {
      onTranscribe: (label, fact) => seen.push([label, fact]),
    })
    expect(result.exitCode).toBe(0)
    expect(seen).toEqual([['reading text', '']])
  })

  it("counts a PDF's pages as they are read", async () => {
    await helper({
      read: {
        lines: [
          { event: 'page', page: 1, of: 2 },
          { event: 'page', page: 2, of: 2 },
          { ok: true, pages: [...DOC.pages, ...DOC.pages] },
        ],
      },
    })
    const pdf = await makePdf(await makeTempDir(), 'scan.pdf', 2)
    const seen: [string, string][] = []
    await execute(parseArgs(['transcribe', pdf]), {
      onTranscribe: (label, fact) => seen.push([label, fact]),
    })
    expect(seen).toEqual([
      ['reading text', ''],
      ['reading text', 'page 1 of 2'],
      ['reading text', 'page 2 of 2'],
    ])
  })

  it('says it is transcribing, then what has been heard and which part of the notes', async () => {
    await helper({
      run: {
        lines: [
          { event: 'model', fraction: 0.25 },
          { event: 'heard', seconds: 30, of: 75 },
          { event: 'notes', part: 1, of: 2 },
          {
            ok: true,
            locale: 'en_US',
            seconds: 75,
            segments: [{ start: 0, end: 3, text: 'Hello and welcome.' }],
          },
        ],
      },
    })
    const dir = await makeTempDir()
    const input = join(dir, 'talk.mp4')
    await writeFile(input, MP4)
    const seen: [string, string][] = []
    const result = await execute(parseArgs(['transcribe', input]), {
      onTranscribe: (label, fact) => seen.push([label, fact]),
    })
    expect(result.exitCode).toBe(0)
    expect(seen).toEqual([
      ['transcribing', ''],
      // The speech model's download: a true fraction, from macOS.
      ['transcribing', 'getting the speech model, 25%'],
      ['transcribing', 'heard 0:30 of 1:15'],
      ['transcribing', 'writing notes, part 1 of 2'],
    ])
  })
})
