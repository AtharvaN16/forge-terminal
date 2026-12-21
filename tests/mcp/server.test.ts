import { existsSync } from 'node:fs'
import { cp, mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport } from '@modelcontextprotocol/server'
import AdmZip from 'adm-zip'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatMatrix, targetIdsFor } from '../../src/core/capabilities.js'
import type {
  FormatsJson,
  PaletteJson,
  ProbeJson,
  RunJson,
  ScaleJson,
} from '../../src/core/report-data.js'
import { editsLockedPdfs } from '../../src/engines/pdf-lock.js'
import { unlocks } from '../../src/engines/pdfium.js'
import { probe } from '../../src/engines/registry.js'
import { createForgeServer, instructionsFor } from '../../src/mcp/server.js'
import { fakeExtensions } from '../helpers/fake-extension.js'
import {
  makeDocx,
  makeGradientPng,
  makeJpeg,
  makeNoiseImage,
  makePdf,
  makePng,
  makeTempDir,
  makeTransparentPng,
} from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'
import { pinPlatform } from '../helpers/platform.js'

const LOCKED = fileURLToPath(new URL('../fixtures/locked-hunter2.pdf', import.meta.url))

let client: Client

beforeEach(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await createForgeServer().connect(serverSide)
  client = new Client({ name: 'forge-test', version: '0' })
  await client.connect(clientSide)
})

afterEach(async () => {
  await client.close()
})

interface ToolOutcome<T> {
  isError: boolean
  doc: T
  text: string
  links: string[]
}

async function call<T = RunJson>(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome<T>> {
  const result = await client.callTool({ name, arguments: args })
  const content = (result.content ?? []) as { type: string; text?: string; uri?: string }[]
  return {
    isError: result.isError === true,
    doc: result.structuredContent as T,
    text: content
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('\n'),
    links: content.filter((c) => c.type === 'resource_link').map((c) => c.uri ?? ''),
  }
}

describe('the tool list', () => {
  it('offers exactly the eleven tools, annotated', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      'forge_card',
      'forge_clip',
      'forge_compress',
      'forge_convert',
      'forge_formats',
      'forge_palette',
      'forge_pdf',
      'forge_probe',
      'forge_read_text',
      'forge_scale',
      'forge_transcribe',
    ])
    const byName = new Map(tools.map((t) => [t.name, t]))
    expect(byName.get('forge_probe')?.annotations?.readOnlyHint).toBe(true)
    // The colour tools write no file, but copy: true replaces the clipboard.
    for (const name of ['forge_palette', 'forge_scale', 'forge_card']) {
      expect(byName.get(name)?.annotations, name).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      })
    }
    expect(byName.get('forge_convert')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    })
  })
})

describe('the input schemas', () => {
  /**
   * The JSON Schema every provider accepts. Each one takes a different subset,
   * and one tool outside it fails every request that carries Forge's tools:
   * - Gemini takes an OpenAPI subset: no `oneOf`, `const`, `$ref` or
   *   `additionalProperties`, and `enum` values must be strings
   *   ("enum[0]: cannot be empty").
   * - Codex turns MCP schemas into its own smaller set of types, and other
   *   clients (OpenCode, Cursor) clean schemas up in their own ways.
   * So Forge keeps to the plain part all of them share: no unions, no
   * constants, no references. Rules a schema cannot say this way, such as
   * "exactly one of", are checked in the tool and written in its description.
   */
  const PORTABLE = new Set([
    'type',
    'description',
    'properties',
    'required',
    'items',
    'enum',
    'minimum',
    'maximum',
    'minItems',
    'maxItems',
    'minLength',
    'maxLength',
  ])
  const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean'])

  function problems(schema: unknown, at: string): string[] {
    if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
      return [`${at}: not a schema`]
    }
    const node = schema as Record<string, unknown>
    const found: string[] = []
    for (const key of Object.keys(node)) {
      if (!PORTABLE.has(key)) found.push(`${at}.${key}`)
    }
    if (typeof node.type !== 'string' || !TYPES.has(node.type)) found.push(`${at}: type`)
    if (node.enum !== undefined) {
      const values = node.enum as unknown[]
      if (
        node.type !== 'string' ||
        values.length === 0 ||
        values.some((v) => typeof v !== 'string')
      ) {
        found.push(`${at}.enum: not strings`)
      }
    }
    if (node.type === 'object') {
      for (const [name, sub] of Object.entries((node.properties ?? {}) as object)) {
        found.push(...problems(sub, `${at}.${name}`))
      }
    }
    if (node.type === 'array') found.push(...problems(node.items, `${at}[]`))
    return found
  }

  it('keep to the JSON Schema every provider accepts', async () => {
    const { tools } = await client.listTools()
    const found: string[] = []
    for (const t of tools) {
      // The top level is always an object; `$schema` there is metadata that
      // clients drop before a schema reaches the model.
      const { $schema: _, ...top } = t.inputSchema as Record<string, unknown>
      expect(top.type, t.name).toBe('object')
      found.push(...problems(top, t.name))
    }
    expect(found).toEqual([])
  })

  it('still refuse what the plain schemas no longer say', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'a.pdf', 4)
    const png = await makePng(dir, 'a.png')
    const refused = async (name: string, args: Record<string, unknown>) =>
      (await call(name, args)).isError
    expect(await refused('forge_pdf', { op: 'rotate', paths: [pdf], degrees: 45 })).toBe(true)
    expect(await refused('forge_convert', { paths: [png], to: 'png', boost: 5 })).toBe(true)
    for (const split of [
      { mode: 'every-n' },
      { mode: 'points' },
      { mode: 'points', after: [] },
      { mode: 'every-page', n: 2 },
      { mode: 'every-n', n: 2, after: [1] },
    ]) {
      expect(
        await refused('forge_pdf', { op: 'split', paths: [pdf], split }),
        JSON.stringify(split),
      ).toBe(true)
    }
    for (const resize of [{}, { percent: 50, width: 10 }, { width: 10, height: 10 }]) {
      expect(await refused('forge_convert', { paths: [png], resize }), JSON.stringify(resize)).toBe(
        true,
      )
    }
  })

  it('split every n pages and after given pages, in the plain shape', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'a.pdf', 4)
    const everyTwo = await call('forge_pdf', {
      op: 'split',
      paths: [pdf],
      split: { mode: 'every-n', n: 2 },
    })
    expect(everyTwo.isError, everyTwo.text).toBe(false)
    expect(everyTwo.doc.results[0]?.outputs).toHaveLength(2)
    const dir2 = await makeTempDir()
    const pdf2 = await makePdf(dir2, 'b.pdf', 4)
    const after = await call('forge_pdf', {
      op: 'split',
      paths: [pdf2],
      split: { mode: 'points', after: [1] },
    })
    expect(after.isError, after.text).toBe(false)
    expect(after.doc.results[0]?.outputs).toHaveLength(2)
  })
})

describe('the instructions', () => {
  it('say when to reach for Forge, naming the tool and argument for each case', () => {
    const text = instructionsFor('darwin')
    for (const words of [
      'maxSize',
      'resize',
      'HEIC',
      'forge_transcribe',
      'forge_read_text',
      'copy: true',
      'Figma',
    ]) {
      expect(text, words).toContain(words)
    }
  })
})

describe('forge_convert', () => {
  describe('sharpen', () => {
    // The catalogue offers boost on macOS; see pinPlatform.
    pinPlatform('darwin')
    const fake = fakeExtensions()
    afterEach(() => fake.restore())

    it('runs the boost extension at scale 1, writing name-sharp at the same size', async () => {
      await fake.install(await fake.home(), 'boost')
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const before = await sharp(png).metadata()
      const out = await call('forge_convert', { paths: [png], to: 'png', sharpen: true })
      const sharp1 = join(dir, 'a-sharp.png')
      expect(out.isError).toBe(false)
      expect(out.doc.results[0]?.outputs).toEqual([sharp1])
      const after = await sharp(sharp1).metadata()
      expect([after.width, after.height]).toEqual([before.width, before.height])
    })

    it('refuses two operations at once, writing nothing', async () => {
      await fake.install(await fake.home(), 'boost')
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png], to: 'png', sharpen: true, boost: 2 })
      expect(out.isError).toBe(true)
      expect(out.text).toContain('one operation at a time')
      expect(await readdir(dir)).toEqual(['a.png'])
    })
  })

  describe('trim and resize', () => {
    it('resizes by percent, keeping the format and naming the result by its size', async () => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png], resize: { percent: 50 } })
      const half = join(dir, 'a-20x10.png')
      expect(out.isError).toBe(false)
      expect(out.doc.results[0]?.outputs).toEqual([half])
      const meta = await sharp(half).metadata()
      expect([meta.format, meta.width, meta.height]).toEqual(['png', 20, 10])
    })

    it('still needs `to` for anything but trim and resize, and refuses a pdf one', async () => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png] })
      expect(out.isError).toBe(true)
      expect(out.text).toContain('needs `to`')
      expect(await readdir(dir)).toEqual(['a.png'])
      const pdf = await call('forge_convert', { paths: [png], trim: true, to: 'pdf' })
      expect(pdf.isError).toBe(true)
      expect(await readdir(dir)).toEqual(['a.png'])
    })

    it.each([
      ['trim', { trim: true }],
      ['resize', { resize: { percent: 50 } }],
    ])('refuses pages with %s, as the CLI does, writing nothing', async (what, edit) => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png], pages: '1', ...edit })
      expect(out.isError).toBe(true)
      expect(out.text).toContain(`${what} cannot be combined with pages`)
      expect(await readdir(dir)).toEqual(['a.png'])
    })
  })

  describe('crop', () => {
    it('cuts the largest box of the shape, keeping the format without `to`', async () => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png], crop: '1:1' })
      const square = join(dir, 'a-cropped-1x1.png')
      expect(out.isError).toBe(false)
      expect(out.doc.results[0]?.outputs).toEqual([square])
      const meta = await sharp(square).metadata()
      expect([meta.format, meta.width, meta.height]).toEqual(['png', 20, 20])
    })

    it('resizes the cropped image into `to`', async () => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const args = { paths: [png], crop: '1:1', resize: { width: 10 }, to: 'webp' }
      const out = await call('forge_convert', args)
      const small = join(dir, 'a-cropped-1x1-10x10.webp')
      expect(out.isError).toBe(false)
      expect(out.doc.results[0]?.outputs).toEqual([small])
    })

    it.each([
      ['trim', { trim: true }, 'crop cannot be combined with trim'],
      ['boost', { boost: 2, to: 'png' }, 'crop cannot be combined with boost'],
      ['pages', { pages: '1' }, 'crop cannot be combined with pages'],
      ['a shape that is not W:H', { crop: '16x9' }, 'not a shape'],
    ])('refuses %s, writing nothing', async (_name, extra, says) => {
      const dir = await makeTempDir()
      const png = await makePng(dir, 'a.png')
      const out = await call('forge_convert', { paths: [png], crop: '1:1', ...extra })
      expect(out.isError).toBe(true)
      expect(out.text).toContain(says)
      expect(await readdir(dir)).toEqual(['a.png'])
    })
  })

  it('converts, returns the §3.2 shape and a file:// link per output', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'a.jpg')
    const out = await call('forge_convert', { paths: [jpg], to: 'webp' })
    const webp = join(dir, 'a.webp')
    expect(out.isError).toBe(false)
    expect(out.doc.ok).toBe(true)
    expect(out.doc.results[0]?.outputs).toEqual([webp])
    expect(out.links).toEqual([pathToFileURL(webp).href])
    expect(existsSync(webp)).toBe(true)
  })

  it('never overwrites unless asked: an existing output is a tool error the model can act on', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'a.jpg')
    await call('forge_convert', { paths: [jpg], to: 'webp' })
    const again = await call('forge_convert', { paths: [jpg], to: 'webp' })
    expect(again.isError).toBe(true)
    expect(again.doc.failures[0]?.code).toBe('output-exists')
    const forced = await call('forge_convert', { paths: [jpg], to: 'webp', overwrite: true })
    expect(forced.isError).toBe(false)
  })

  it('refuses a relative path rather than resolving it against the server cwd', async () => {
    const out = await call('forge_convert', { paths: ['photo.jpg'], to: 'webp' })
    expect(out.isError).toBe(true)
    expect(out.text).toContain('absolute')
  })

  it('links a path with spaces and accents as a correctly encoded file:// URI', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'my photo é.jpg')
    const out = await call('forge_convert', { paths: [jpg], to: 'png' })
    const png = join(dir, 'my photo é.png')
    expect(out.doc.results[0]?.outputs).toEqual([png])
    expect(out.links).toEqual([pathToFileURL(png).href])
    expect(out.links[0]).toContain('my%20photo%20%C3%A9.png')
  })

  describe('an encrypted PDF', () => {
    let originalStdin: NodeJS.ReadableStream
    beforeEach(() => {
      originalStdin = process.stdin
    })
    afterEach(() => {
      Object.defineProperty(process, 'stdin', { value: originalStdin, configurable: true })
    })

    async function locked(): Promise<string> {
      const dir = await mkdtemp(join(tmpdir(), 'forge-mcp-'))
      const path = join(dir, 'locked.pdf')
      await cp(LOCKED, path)
      return path
    }

    it('without a password is refused, and stdin (the protocol) is never read', async () => {
      const explosive = new Readable({
        read() {
          this.destroy(new Error('the MCP server read stdin'))
        },
      })
      // A TTY, so that a prompt would attach readline and trip the read guard.
      Object.assign(explosive, { isTTY: true })
      Object.defineProperty(process, 'stdin', { value: explosive, configurable: true })
      const out = await call('forge_convert', { paths: [await locked()], to: 'png' })
      expect(out.isError).toBe(true)
      expect(out.doc.failures[0]?.code).toBe('encrypted-source')
    })

    it('with the right password renders every page', async () => {
      const path = await locked()
      const out = await call('forge_convert', { paths: [path], to: 'png', password: 'hunter2' })
      expect(out.isError).toBe(false)
      expect(out.doc.results[0]?.outputs).toHaveLength(3)
      expect(out.links).toHaveLength(3)
    })

    it('with a wrong password says so, and never echoes it', async () => {
      const out = await call('forge_convert', {
        paths: [await locked()],
        to: 'png',
        password: 'not-the-password',
      })
      expect(out.isError).toBe(true)
      expect(out.doc.failures[0]?.hint).toContain("didn't open it")
      expect(JSON.stringify(out)).not.toContain('not-the-password')
    })

    it.skipIf(!editsLockedPdfs())(
      'on a Mac, rotates it with the password and keeps it locked',
      async () => {
        const path = await locked()
        const out = await call('forge_pdf', {
          op: 'rotate',
          paths: [path],
          degrees: 90,
          password: 'hunter2',
        })
        expect(out.isError).toBe(false)
        const written = out.doc.results[0]?.outputs[0] as string
        expect(await unlocks(written, '')).toBe(false)
        expect(await unlocks(written, 'hunter2')).toBe(true)
        expect(JSON.stringify(out)).not.toContain('hunter2')
      },
    )
  })
})

describe('forge_compress', () => {
  it('compresses by quality beside the source', async () => {
    const dir = await makeTempDir()
    const jpg = await makeNoiseImage(dir, 'a.jpg', 64, 'jpeg')
    const out = await call('forge_compress', { paths: [jpg], quality: 40 })
    expect(out.isError).toBe(false)
    expect(out.doc.results[0]?.outputs).toEqual([join(dir, 'a-small.jpg')])
  })

  it('compresses to fit a size', async () => {
    const dir = await makeTempDir()
    const jpg = await makeNoiseImage(dir, 'a.jpg', 64, 'jpeg')
    const out = await call('forge_compress', { paths: [jpg], maxSize: '1mb' })
    expect(out.isError).toBe(false)
  })

  it('wants exactly one of quality or maxSize', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'a.jpg')
    expect(
      (await call('forge_compress', { paths: [jpg], quality: 40, maxSize: '1mb' })).isError,
    ).toBe(true)
    expect((await call('forge_compress', { paths: [jpg] })).isError).toBe(true)
  })
})

describe('forge_pdf', () => {
  it('splits every page', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'doc.pdf', 3)
    const out = await call('forge_pdf', {
      op: 'split',
      paths: [pdf],
      split: { mode: 'every-page' },
    })
    expect(out.isError).toBe(false)
    expect(out.doc.results[0]?.outputs).toHaveLength(3)
  })

  it('merges in the order given', async () => {
    const dir = await makeTempDir()
    const a = await makePdf(dir, 'a.pdf', 1)
    const b = await makePdf(dir, 'b.pdf', 2)
    const out = await call('forge_pdf', { op: 'merge', paths: [a, b] })
    expect(out.isError).toBe(false)
    expect(out.doc.results[0]?.sources).toEqual([a, b])
  })

  it('rotates', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'doc.pdf', 2)
    expect((await call('forge_pdf', { op: 'rotate', paths: [pdf], degrees: 90 })).isError).toBe(
      false,
    )
  })

  it('refuses extract without pages, writing nothing', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'doc.pdf', 2)
    const before = await readdir(dir)
    const out = await call('forge_pdf', { op: 'extract', paths: [pdf] })
    expect(out.isError).toBe(true)
    expect(out.doc.failures[0]?.code).toBe('invalid-arguments')
    expect(await readdir(dir)).toEqual(before)
  })
})

describe('forge_convert background', () => {
  it('refuses a background that is not a colour before touching a file', async () => {
    const dir = await makeTempDir()
    const png = await makeTransparentPng(dir, 'a.png')
    for (const to of ['jpeg', 'png']) {
      const out = await call('forge_convert', { paths: [png], to, background: 'notacolour' })
      expect(out.isError).toBe(true)
      expect(out.doc.failures[0]?.code).toBe('invalid-arguments')
    }
    expect(await readdir(dir)).toEqual(['a.png'])
  })
})

describe('forge_probe and forge_formats', () => {
  it('probes with the same facts as the CLI', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'doc.pdf', 3)
    const out = await call<ProbeJson>('forge_probe', { paths: [pdf] })
    expect(out.isError).toBe(false)
    expect(out.doc.probes[0]).toMatchObject({
      pages: 3,
      targets: targetIdsFor(await probe(pdf)),
    })
  })

  it('names no page count or size it does not know (QA: "0 pages")', async () => {
    const dir = await makeTempDir()
    const docx = await makeDocx(dir, 'a.docx')
    const zip = new AdmZip(docx)
    zip.deleteFile('docProps/app.xml')
    zip.writeZip(docx)
    const out = await call<ProbeJson>('forge_probe', { paths: [docx] })
    expect(out.isError).toBe(false)
    expect(out.text).toContain('a.docx: docx, ')
    expect(out.text).not.toMatch(/0 pages|undefined/)
  })

  it.skipIf(!ffmpegHere)('probes one file of every kind in one call', async () => {
    const dir = await makeTempDir()
    const paths = [
      await makeJpeg(dir, 'a.jpg'),
      await makePdf(dir, 'b.pdf', 2),
      await makeDocx(dir, 'c.docx'),
      await makeClip({ ext: 'mp4' }),
      await makeClip({ soundOnly: true, ext: 'mp3' }),
    ]
    const out = await call<ProbeJson>('forge_probe', { paths })
    expect(out.text).not.toMatch(/validation/i)
    expect(out.isError).toBe(false)
    expect(out.doc.probes.map((p) => p.kind)).toEqual([
      'image',
      'document',
      'document',
      'media',
      'media',
    ])
    expect(out.doc.probes[3]).toMatchObject({ width: 320, height: 240, fps: 30 })
    expect(out.doc.probes[3]?.duration).toBeGreaterThan(1)
    expect(out.doc.probes[4]?.duration).toBeGreaterThan(1)
  })

  it('lists formats from the engines', async () => {
    const out = await call<FormatsJson>('forge_formats', {})
    expect(out.doc.formats).toEqual(formatMatrix())
  })
})

describe('writing tools called in parallel', () => {
  it('never lets two calls overwrite each other without overwrite:true', async () => {
    const dir = await makeTempDir()
    const fromPng = await makeTransparentPng(dir, 'photo.png') // 32×32
    const fromJpeg = await makeJpeg(dir, 'photo.jpg') // 40×20

    const [a, b] = await Promise.all([
      call('forge_convert', { paths: [fromPng], to: 'webp' }),
      call('forge_convert', { paths: [fromJpeg], to: 'webp' }),
    ])

    const winners = [a, b].filter((r) => !r.isError)
    const losers = [a, b].filter((r) => r.isError)
    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(1)
    expect(losers[0]?.doc.results).toEqual([])
    expect(losers[0]?.doc.failures[0]?.code).toBe('output-exists')

    // The file on disk is the winner's, not replaced by the loser's.
    const winnerSource = winners[0]?.doc.results[0]?.source
    const { width, height } = await sharp(join(dir, 'photo.webp')).metadata()
    expect(winnerSource === fromPng ? [32, 32] : [40, 20]).toEqual([width, height])
  })

  it('keeps going after a call fails', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const [bad, good] = await Promise.all([
      call('forge_convert', { paths: [join(dir, 'missing.png')], to: 'webp' }),
      call('forge_convert', { paths: [src], to: 'png' }),
    ])
    expect(bad.isError).toBe(true)
    expect(good.isError).toBe(false)
    expect(existsSync(join(dir, 'photo.png'))).toBe(true)
  })
})

describe('colour tools', () => {
  it('forge_scale returns the scale document', async () => {
    const out = await call<ScaleJson>('forge_scale', { colour: '#6579FD' })
    expect(out.isError).toBe(false)
    expect(out.doc.scale.reference).toBe('#6579FD')
    expect(out.doc.scale.steps).toHaveLength(11)
  })

  it('forge_palette returns the palette, and inside a colour its shades', async () => {
    const dir = await makeTempDir()
    const jpg = await makeJpeg(dir, 'a.jpg')
    const out = await call<PaletteJson>('forge_palette', { path: jpg })
    expect(out.isError).toBe(false)
    const first = out.doc.palette.colours[0]?.hex ?? expect.fail('no colours')
    const inner = await call<PaletteJson>('forge_palette', { path: jpg, inside: first })
    expect(inner.doc.palette.inside).toBe(first)
  })

  it('refuses a relative path, as every other tool does', async () => {
    const out = await call('forge_palette', { path: 'photo.jpg' })
    expect(out.isError).toBe(true)
    expect(out.text).toContain('absolute')
  })

  it('palette text gives whole percentages that add up to 100', async () => {
    const dir = await makeTempDir()
    const png = await makeGradientPng(dir, 'g.png', 64)
    const out = await call<PaletteJson>('forge_palette', { path: png })
    const pcts = [...out.text.matchAll(/ (\d+)%/g)].map((m) => Number(m[1]))
    expect(pcts.reduce((a, b) => a + b, 0)).toBe(100)
  })

  it('refusals are errors with a reason, not a malformed document', async () => {
    const dir = await makeTempDir()
    const pdf = await call('forge_palette', { path: await makePdf(dir, 'x.pdf') })
    expect(pdf.isError).toBe(true)
    expect(pdf.text).toContain('not an image')
    expect(pdf.text).toContain('A palette is taken from a photo')
    const bad = await call('forge_scale', { colour: 'notacolour' })
    expect(bad.isError).toBe(true)
    expect(bad.text).toContain('not a colour')
  })

  it('forge_card draws written colours as a Figma card, one named layer each', async () => {
    const out = await call('forge_card', {
      title: 'Cream blue',
      colours: [
        { name: 'bg', colour: '#f8f1e6' },
        { name: 'blue/600', colour: '#1c50b5' },
        { name: 'ink', colour: 'rgb(30 26 21)' },
      ],
    })
    expect(out.isError).toBe(false)
    const svg = out.text
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('>Cream blue</text>')
    expect(svg).toContain('>3 colours</text>')
    // Layer names, names under the swatches, exact fills.
    expect(svg).toContain('<g id="bg"')
    expect(svg).toContain('<g id="blue-600"')
    expect(svg).toContain('>blue/600</text>')
    expect(svg.match(/id="swatch"[^>]*fill="(#[0-9A-Fa-f]{6})"/g)).toHaveLength(3)
    expect(svg).toMatch(/fill="#F8F1E6"/i)
    expect(svg).toMatch(/fill="#1C50B5"/i)
    expect(svg).toMatch(/fill="#1E1A15"/i)
  })

  it('forge_card wraps a long list to rows of eight', async () => {
    const colours = Array.from({ length: 15 }, (_, i) => ({ name: `c-${i}`, colour: '#336699' }))
    const out = await call('forge_card', { title: 'Many', colours })
    const ys = [...out.text.matchAll(/translate\(\d+ (\d+)\)/g)].map((m) => m[1])
    expect(ys).toHaveLength(15)
    expect(new Set(ys).size).toBe(2)
  })

  it('forge_card refuses every entry that is not a colour, by name, and draws nothing', async () => {
    const out = await call('forge_card', {
      title: 'Broken',
      colours: [
        { name: 'bg', colour: '#f8f1e6' },
        { name: 'accent', colour: 'brand blue' },
        { name: 'line', colour: '#12' },
      ],
    })
    expect(out.isError).toBe(true)
    expect(out.text).not.toContain('<svg')
    expect(out.text).toContain('accent')
    expect(out.text).toContain('brand blue')
    expect(out.text).toContain('line')
    expect(out.text).not.toMatch(/\bbg\b/)
  })
})
