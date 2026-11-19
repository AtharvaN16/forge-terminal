import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { execute } from '../../src/cli/execute.js'
import { savePreferences } from '../../src/config/preferences.js'
import { makeJpeg, makePdf, makeTempDir } from '../helpers/fixtures.js'

async function titleOf(argv: string[]): Promise<string | undefined> {
  const out = await execute(parseArgs(argv), { json: true })
  const doc = JSON.parse(out.stdout[0] ?? '{}') as { failures?: { title: string }[] }
  return doc.failures?.[0]?.title
}

describe('a refusal names what was asked', () => {
  it('for a media flag on an image', async () => {
    const jpg = await makeJpeg(await makeTempDir(), 'a.jpg')
    expect(await titleOf([jpg, '--cut', '0:01-0:02', '--json'])).toBe('Cannot cut these files')
    expect(await titleOf([jpg, '--mute', '--json'])).toBe('Cannot mute these files')
    expect(await titleOf([jpg, '--speed', '2', '--json'])).toBe('Cannot edit these files')
  })

  it('for a preset on a PDF', async () => {
    const dir = await makeTempDir()
    const pdf = await makePdf(dir, 'a.pdf', 1)
    await savePreferences({ presets: [{ name: 'blog', steps: { to: 'webp' }, saveTo: 'same' }] })
    expect(await titleOf([pdf, '--preset', 'blog', '--json'])).toBe(
      'Cannot run a preset on these files',
    )
  })
})
