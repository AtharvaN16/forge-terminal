// The config's own quality is the app's slider start, never the CLI's: with
// no --quality, the CLI encodes each format at its default (B2, 2026-11).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { makeJpeg, makeTempDir } from '../helpers/fixtures.js'

const saved = process.env.XDG_CONFIG_HOME
let config: string
beforeEach(async () => {
  config = await makeTempDir()
  process.env.XDG_CONFIG_HOME = config
})
afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = saved
})

describe('the CLI and the config’s quality', () => {
  it('keeps the format’s default when the config sets a quality', async () => {
    const dir = await makeTempDir()
    const src = await makeJpeg(dir, 'photo.jpg')
    const run = async (name: string) => {
      const out = join(dir, name)
      const r = await execute(parseArgs([src, '-t', 'webp', '-o', out]))
      expect(r.exitCode).toBe(0)
      return readFile(out)
    }
    const plain = await run('plain.webp')
    await mkdir(join(config, 'forge'), { recursive: true })
    await writeFile(join(config, 'forge', 'config.json'), JSON.stringify({ quality: 5 }))
    const withConfig = await run('config.webp')
    expect(withConfig.equals(plain)).toBe(true)
  })
})
