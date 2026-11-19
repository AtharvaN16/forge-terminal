// A PDF that renders to one picture, with `-o name.png`, writes that file —
// not a folder named name.png (09-install #4, 07-cli #13).
import { statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { makePdf, makeTempDir } from '../helpers/fixtures.js'

const forge = (...argv: string[]) => execute(parseArgs(argv))

describe('one page out, -o a file name', () => {
  it('a one-page PDF --to png -o one.png writes the file one.png', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'blank.pdf', 1)
    const out = await forge(src, '--to', 'png', '--dpi', '36', '-o', join(dir, 'o', 'one.png'))
    expect(out.exitCode).toBe(0)
    expect(statSync(join(dir, 'o', 'one.png')).isFile()).toBe(true)
    expect((await sharp(join(dir, 'o', 'one.png')).metadata()).format).toBe('png')
  })

  it('--pages 2 of three with -o p.jpg writes the file p.jpg', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'three.pdf', 3)
    const out = await forge(
      src,
      '--to',
      'jpg',
      '--pages',
      '2',
      '--dpi',
      '36',
      '-o',
      join(dir, 'p.jpg'),
    )
    expect(out.exitCode).toBe(0)
    expect(statSync(join(dir, 'p.jpg')).isFile()).toBe(true)
  })

  it('several pages still go into the folder -o names', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'three.pdf', 3)
    const out = await forge(src, '--to', 'png', '--dpi', '36', '-o', join(dir, 'pages/'))
    expect(out.exitCode).toBe(0)
    expect((await readdir(join(dir, 'pages'))).sort()).toEqual([
      'three-1.png',
      'three-2.png',
      'three-3.png',
    ])
  })

  it('several pages with -o pages.png write pages-1.png… beside it, not a folder', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'three.pdf', 3)
    const out = await forge(src, '--to', 'png', '--dpi', '36', '-o', join(dir, 'o', 'pages.png'))
    expect(out.exitCode).toBe(0)
    expect((await readdir(join(dir, 'o'))).sort()).toEqual([
      'pages-1.png',
      'pages-2.png',
      'pages-3.png',
    ])
  })

  it('pads to the widest page number, as the default names do', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'twelve.pdf', 12)
    const out = await forge(
      src,
      '--to',
      'jpg',
      '--pages',
      '2,10',
      '--dpi',
      '36',
      '-o',
      join(dir, 'p.jpg'),
    )
    expect(out.exitCode).toBe(0)
    const names = (await readdir(dir)).filter((n) => n.startsWith('p-')).sort()
    expect(names).toEqual(['p-02.jpg', 'p-10.jpg'])
  })

  it('-o pages.png with no --to writes PNGs', async () => {
    const dir = await makeTempDir()
    const src = await makePdf(dir, 'two.pdf', 2)
    const out = await forge(src, '--dpi', '36', '-o', join(dir, 'pages.png'))
    expect(out.exitCode).toBe(0)
    expect((await sharp(join(dir, 'pages-2.png')).metadata()).format).toBe('png')
  })
})
