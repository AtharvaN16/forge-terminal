// `-o=path` is the path, not a folder named `=path`; `-o -` is refused, as
// Forge has no stdout mode (07-cli #14).
import { describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'

describe('short flags written with =', () => {
  it('-o=out/x.webp, -t=webp and -q=70 read as their values', () => {
    expect(parseArgs(['photo.jpg', '-t=webp', '-q=70', '-o=out/x.webp'])).toMatchObject({
      kind: 'convert',
      target: 'webp',
      output: 'out/x.webp',
      options: { quality: 70 },
    })
  })

  it('after -- a name starting -o= is a file', () => {
    expect(parseArgs(['--to', 'webp', '--', '-o=x.jpg'])).toMatchObject({ inputs: ['-o=x.jpg'] })
  })
})

describe('-o -', () => {
  it.each([
    [['photo.jpg', '--to', 'webp', '-o', '-']],
    [['photo.jpg', '--resize', '50%', '-o', '-']],
    [['photo.jpg', '--to', 'webp', '--output=-']],
  ])('%j is refused', (argv) => {
    expect(() => parseArgs(argv)).toThrow(expect.objectContaining({ code: 'invalid-arguments' }))
  })
})
