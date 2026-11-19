import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { makeJpeg, makeTempDir } from '../helpers/fixtures.js'

describe('-o naming one format while --to asks for another', () => {
  it('says the two conflict, and how to settle it', async () => {
    const dir = await makeTempDir()
    const photo = await makeJpeg(dir, 'photo.jpg')
    const result = await execute(parseArgs([photo, '--to', 'webp', '-o', `${dir}/y.png`]))
    expect(result.exitCode).toBe(2)
    const err = result.stderr.join('\n')
    expect(err).toContain('-o y.png conflicts with --to webp.')
    expect(err).toContain('Name it y.webp, or use --to png.')
  })
})
