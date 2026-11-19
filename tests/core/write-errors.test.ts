import { describe, expect, it } from 'vitest'
import {
  badBackground,
  classifyWriteError,
  conversionFailed,
  nameTooLong,
  noSpeech,
  noText,
  sourceChanged,
} from '../../src/core/errors.js'

const errno = (code: string, message: string, path?: string) =>
  Object.assign(new Error(message), { code, ...(path ? { path } : {}) })

describe('a failed conversion says why when the system did', () => {
  it.each([
    [errno('ENOSPC', 'ENOSPC: no space left on device, write'), 'disk-full', 'Disk full'],
    [new Error('Error writing output: No space left on device'), 'disk-full', 'Disk full'],
    [errno('EDQUOT', 'EDQUOT: disk quota exceeded'), 'disk-full', 'Disk full'],
    [
      errno('ENAMETOOLONG', 'ENAMETOOLONG: name too long, open', '/out/x.png'),
      'path-too-long',
      'Name too long',
    ],
    [new Error('VipsForeignSave: File name too long'), 'path-too-long', 'Name too long'],
    [
      errno('EACCES', 'EACCES: permission denied, open', '/locked/x.png'),
      'permission-denied',
      'Permission denied',
    ],
    [
      errno('ENOTDIR', 'ENOTDIR: not a directory, open', '/a-file/x.png'),
      'output-invalid',
      'Cannot write there',
    ],
  ])('%s', (cause, code, title) => {
    const e = conversionFailed('/in/photo.jpg', cause)
    expect([e.code, e.title]).toEqual([code, title])
    expect(e.hint ?? '').not.toContain('--debug')
    expect(e.cause).toBe(cause)
  })

  it('names a cut-off file as damaged, by its format when known', () => {
    const cause = new Error('VipsJpeg: Premature end of JPEG file')
    expect(conversionFailed('/in/photo.jpg', cause, 'jpeg')).toMatchObject({
      code: 'corrupt-source',
      title: 'Damaged JPEG',
    })
    expect(
      conversionFailed('/in/photo.png', new Error('pngload: libpng read error')),
    ).toMatchObject({ code: 'corrupt-source' })
  })

  it('stays a conversion failure when nothing says more', () => {
    expect(conversionFailed('/in/photo.jpg', new Error('vips exploded')).code).toBe(
      'conversion-failed',
    )
  })
})

describe('the words (QA round 2, section A)', () => {
  it('names the output when the disk filled writing it, the source otherwise', () => {
    const known = classifyWriteError('/out/out.png', errno('ENOSPC', 'ENOSPC: no space left'))
    expect(known).toMatchObject({
      detail: 'There is no space left to write out.png.',
      hint: 'Free up disk space, or choose a different --output.',
      shellHint: 'Free up disk space, or choose a different folder.',
    })
    const unknown = conversionFailed('/in/photo.jpg', new Error('No space left on device'))
    expect(unknown.detail).toBe('photo.jpg could not be converted: no disk space left.')
    const withPath = conversionFailed(
      '/in/photo.jpg',
      errno('ENOSPC', 'ENOSPC: no space left', '/out/out.png'),
    )
    expect(withPath.detail).toBe('There is no space left to write out.png.')
  })

  it('says a name is too long to write', () => {
    expect(nameTooLong('/out/long.png').detail).toBe('long.png is too long to write.')
  })

  it('says a changed file wrote nothing', () => {
    expect(sourceChanged('/in/clip.mp4').detail).toBe(
      'clip.mp4 changed while converting, so nothing was written.',
    )
  })

  it('ends no speech and no text with a full stop', () => {
    expect(noSpeech('/in/tone.wav').detail).toBe('No speech found in tone.wav.')
    expect(noText('/in/shot.png').detail).toBe('No text found in shot.png.')
  })

  it('quotes a bad colour with single quotes and shows a hex code with its #', () => {
    expect(badBackground('notacolour')).toMatchObject({
      detail: "--background takes a colour, not 'notacolour'.",
      hint: 'Try a hex code (#ffffff), rgb(), hsl(), oklch() or a colour name.',
    })
    expect(badBackground('x', 'background').detail).toBe("background takes a colour, not 'x'.")
  })
})
