import { describe, expect, it } from 'vitest'
import { linkRefusal, readLink } from '../../src/core/transcribe/links.js'

const ID = 'jNQXAC9IVRw'
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`

describe('readLink', () => {
  it('reads a watch link as that video', () => {
    expect(readLink(`https://www.youtube.com/watch?v=${ID}`)).toEqual({
      kind: 'video',
      id: ID,
      url: CANONICAL,
    })
  })

  it.each([
    [`https://youtu.be/${ID}?si=AbCdEf`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/live/${ID}?feature=share`],
    [`https://m.youtube.com/watch?v=${ID}`],
    [`https://music.youtube.com/watch?v=${ID}&feature=share`],
    [`youtube.com/watch?v=${ID}`],
    [`  https://www.youtube.com/watch?t=42&v=${ID}  `],
  ])('reads %s as the same video', (text) => {
    expect(readLink(text)).toEqual({ kind: 'video', id: ID, url: CANONICAL })
  })

  it('reads a video opened from a playlist as the video alone', () => {
    expect(
      readLink(`https://www.youtube.com/watch?v=${ID}&list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs`),
    ).toEqual({
      kind: 'video',
      id: ID,
      url: CANONICAL,
    })
  })

  it('tells a playlist apart from a video', () => {
    expect(
      readLink('https://www.youtube.com/playlist?list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs'),
    ).toEqual({
      kind: 'playlist',
    })
  })

  it.each([['/Users/me/talk.mp4'], ['talk.mp4'], ['example.com'], ['']])(
    'does not read %s as a link',
    (text) => {
      expect(readLink(text)).toBeUndefined()
    },
  )

  // A link that names no video is a link still, not a file name (05 #15).
  it.each([
    ['https://vimeo.com/76979871'],
    ['https://example.com/video.mp4'],
    ['HTTP://example.com/talk.m4a'],
    ['https://youtube.com/watch'],
    ['https://www.youtube.com/@RSAorg'],
    ['https://www.youtube.com/watch?v=short'],
    ['https://notyoutube.com/watch?v=jNQXAC9IVRw'],
    ['youtube.com/watch'],
  ])('reads %s as a link to no video', (text) => {
    expect(readLink(text)).toEqual({ kind: 'other' })
  })
})

describe('linkRefusal', () => {
  it('a link to no YouTube video: what to pass instead, on each surface', () => {
    expect(linkRefusal({ kind: 'other' })).toMatchObject({
      title: 'Cannot transcribe this link',
      detail: 'This is not a YouTube video.',
      hint: 'Pass a media file or a YouTube link.',
      shellHint: 'Drop a media file or paste a YouTube link.',
    })
  })
})
