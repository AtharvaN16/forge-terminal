import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probe } from '../../src/engines/registry.js'
import { makeTempDir } from '../helpers/fixtures.js'

/** A 1×1 24-bit BMP, which sharp cannot read. */
function bmp(): Buffer {
  const b = Buffer.alloc(58)
  b.write('BM', 0, 'latin1')
  b.writeUInt32LE(58, 2)
  b.writeUInt32LE(54, 10)
  b.writeUInt32LE(40, 14)
  b.writeInt32LE(1, 18)
  b.writeInt32LE(1, 22)
  b.writeUInt16LE(1, 26)
  b.writeUInt16LE(24, 28)
  return b
}

async function refusal(name: string, bytes: Buffer | string) {
  const dir = await makeTempDir()
  const path = join(dir, name)
  await writeFile(path, bytes)
  return probe(path).then(
    () => undefined,
    (e: unknown) => e as { code: string; title: string; detail: string; hint?: string },
  )
}

describe('a format Forge has no engine for is unsupported, not damaged', () => {
  it.each([
    ['gradient.bmp', bmp(), 'gradient.bmp is a BMP image, which Forge cannot read.'],
    ['notes.txt', 'Some notes.\nA second line.\n', 'notes.txt is text, which Forge cannot read.'],
    ['notes.md', '# Notes\n\n- one — two\n', 'notes.md is text, which Forge cannot read.'],
    ['notes.html', '<!doctype html><p>Hi</p>', 'notes.html is text, which Forge cannot read.'],
    ['notes.rtf', '{\\rtf1\\ansi Hello}', 'notes.rtf is text, which Forge cannot read.'],
    ['text-named.jpg', 'just text', 'text-named.jpg is text, which Forge cannot read.'],
    [
      'logo.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>',
      'logo.svg is an SVG image, which Forge cannot read.',
    ],
  ])('%s', async (name, bytes, detail) => {
    const e = await refusal(name, bytes)
    expect(e).toMatchObject({ code: 'unsupported-source', title: 'Unsupported file type', detail })
    expect(e?.hint ?? '').not.toContain('0.1')
  })
})

describe('a file in a format Forge reads, but broken, is still damaged', () => {
  it.each([
    [
      'corrupt-header.jpg',
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 0x41)]),
    ],
    ['truncated.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0])],
    ['zero-bytes.jpg', Buffer.alloc(0)],
    ['truncated.pdf', '%PDF-1.7\n1 0 obj\n<< /Type /Catalog'],
    ['random.bin', Buffer.from([0x00, 0x13, 0x37, 0xfe, 0x80, 0x01, 0x02, 0x9c])],
  ])('%s', async (name, bytes) => {
    expect((await refusal(name, bytes))?.code).toBe('corrupt-source')
  })
})

describe('withArticle and kindWord', () => {
  it('says a or an as the label is said', async () => {
    const { withArticle } = await import('../../src/core/errors.js')
    expect(
      ['MP4', 'OGG', 'MP3', 'SVG', 'AVIF', 'PNG', 'JPEG', 'HEIC', 'WebM', 'Opus', 'FLAC'].map(
        withArticle,
      ),
    ).toEqual([
      'an MP4',
      'an OGG',
      'an MP3',
      'an SVG',
      'an AVIF',
      'a PNG',
      'a JPEG',
      'a HEIC',
      'a WebM',
      'an Opus',
      'a FLAC',
    ])
  })

  it('names a recording a video or a sound file, never a document', async () => {
    const { unsupportedTarget } = await import('../../src/core/errors.js')
    const at = (format: 'ogg' | 'mp4', video: boolean) =>
      unsupportedTarget(
        {
          kind: 'media',
          path: `/x/a.${format}`,
          format,
          bytes: 1,
          facts: {
            duration: 1,
            ...(video
              ? { video: { codec: 'h264', width: 2, height: 2, fps: 1, rotation: 0, hdr: false } }
              : {}),
          },
        },
        'png',
        [],
      ).detail
    expect(at('ogg', false)).toBe('a.ogg is an OGG sound file.')
    expect(at('mp4', true)).toBe('a.mp4 is an MP4 video.')
    expect(at('mp4', false)).toBe('a.mp4 is an MP4 sound file.')
  })
})
