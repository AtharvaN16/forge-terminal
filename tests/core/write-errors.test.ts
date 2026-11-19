import { describe, expect, it } from 'vitest'
import { conversionFailed } from '../../src/core/errors.js'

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
