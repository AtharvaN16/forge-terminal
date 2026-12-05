import { describe, expect, it } from 'vitest'
import { linkFileName, linkRefusal, readLink, siteName } from '../../src/core/links.js'

const ID = 'jNQXAC9IVRw'
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`
const YT = { kind: 'video', id: ID, url: CANONICAL, site: 'YouTube' }

describe('readLink: YouTube', () => {
  it('reads a watch link as that video', () => {
    expect(readLink(`https://www.youtube.com/watch?v=${ID}`)).toEqual(YT)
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
    expect(readLink(text)).toEqual(YT)
  })

  it('reads a video opened from a playlist as the video alone', () => {
    expect(
      readLink(`https://www.youtube.com/watch?v=${ID}&list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs`),
    ).toEqual(YT)
  })

  it('tells a playlist apart from a video', () => {
    expect(
      readLink('https://www.youtube.com/playlist?list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs'),
    ).toEqual({ kind: 'playlist' })
  })

  // A YouTube link that names no video is a link still, not a file name (05 #15).
  it.each([
    ['https://youtube.com/watch'],
    ['https://www.youtube.com/@RSAorg'],
    ['https://www.youtube.com/watch?v=short'],
    ['youtube.com/watch'],
  ])('reads %s as a link to no video', (text) => {
    expect(readLink(text)).toEqual({ kind: 'other' })
  })
})

describe('readLink: every other site', () => {
  it.each([
    ['https://www.instagram.com/reel/C9xKq2LsT4e/', 'Instagram'],
    ['https://www.tiktok.com/@natgeo/video/7301234567890123456', 'TikTok'],
    ['https://x.com/natgeo/status/1790000000000000000', 'X'],
    ['https://twitter.com/natgeo/status/1790000000000000000', 'X'],
    ['https://vimeo.com/76979871', 'Vimeo'],
    ['https://www.reddit.com/r/videos/comments/abc123/title/', 'Reddit'],
    ['https://fb.watch/abcDEF/', 'Facebook'],
    ['https://example.com/video.mp4', 'example.com'],
    ['HTTP://media.example.org/talk.m4a', 'media.example.org'],
    ['https://notyoutube.com/watch?v=jNQXAC9IVRw', 'notyoutube.com'],
  ])('reads %s as a video link from %s', (text, site) => {
    expect(readLink(text)).toEqual({ kind: 'video', url: text.trim(), site })
  })

  it('reads a well-known site without https:// as a link', () => {
    expect(readLink('instagram.com/reel/C9xKq2LsT4e')).toEqual({
      kind: 'video',
      url: 'https://instagram.com/reel/C9xKq2LsT4e',
      site: 'Instagram',
    })
  })

  it.each([['/Users/me/talk.mp4'], ['talk.mp4'], ['example.com'], ['~/Movies/clip.mov'], ['']])(
    'does not read %s as a link',
    (text) => {
      expect(readLink(text)).toBeUndefined()
    },
  )

  it('never reads two links pasted together as one, nor a name with spaces as a link', () => {
    expect(readLink('https://a.com/x https://b.com/y')).toEqual({ kind: 'other' })
    expect(readLink('instagram.com/reel/a b')).toBeUndefined()
  })

  it('reads a broken web address as a link to no video', () => {
    expect(readLink('https://')).toEqual({ kind: 'other' })
  })
})

describe('siteName', () => {
  it.each([
    ['www.instagram.com', 'Instagram'],
    ['m.facebook.com', 'Facebook'],
    ['vm.tiktok.com', 'TikTok'],
    ['old.reddit.com', 'Reddit'],
    ['www.dailymotion.com', 'Dailymotion'],
    ['clips.twitch.tv', 'Twitch'],
    ['www.example.co.uk', 'example.co.uk'],
  ])('%s is %s', (host, name) => {
    expect(siteName(host)).toBe(name)
  })
})

describe('linkRefusal', () => {
  it('a link that names no video: what to pass instead, on each surface', () => {
    expect(linkRefusal({ kind: 'other' })).toMatchObject({
      title: 'Cannot use this link',
      detail: 'This link names no video.',
      hint: "Pass a video's link.",
      shellHint: "Paste a video's link.",
    })
  })

  it('a playlist: one video per run', () => {
    expect(linkRefusal({ kind: 'playlist' })).toMatchObject({
      detail: 'This is a playlist.',
      hint: "Pass one video's link.",
    })
  })

  it('a video link: nothing to refuse', () => {
    expect(linkRefusal(readLink(CANONICAL))).toBeUndefined()
  })
})

describe('linkFileName', () => {
  it('is the title', () => {
    expect(linkFileName({ title: 'Morning run in Lisbon', uploader: 'natgeo', id: 'x' })).toBe(
      'Morning run in Lisbon',
    )
  })

  it('stops before the first hashtag', () => {
    expect(
      linkFileName({ title: 'Sunset swim 🌊 #summer #fyp #travel', uploader: 'ana', id: 'x' }),
    ).toBe('Sunset swim 🌊')
  })

  it('is at most 60 characters, cut at a word', () => {
    const name = linkFileName({
      title: 'A very long caption that keeps going and going about the morning run along the river',
      uploader: 'natgeo',
      id: 'x',
    })
    expect([...name].length).toBeLessThanOrEqual(60)
    expect(name).toBe('A very long caption that keeps going and going about the')
  })

  it('drops what a file name cannot hold', () => {
    expect(linkFileName({ title: 'Q&A: 10/10 — "best" day?', uploader: 'a', id: 'x' })).toBe(
      'Q&A 1010 — best day',
    )
  })

  it('is the uploader and id when there is no title, or only hashtags', () => {
    expect(linkFileName({ title: '', uploader: 'natgeo', id: 'C9xKq2LsT4e' })).toBe(
      'natgeo – C9xKq2LsT4e',
    )
    expect(linkFileName({ title: '#fyp #viral', uploader: 'natgeo', id: 'C9xK' })).toBe(
      'natgeo – C9xK',
    )
  })

  it('never names a file as Windows keeps for devices', () => {
    expect(linkFileName({ title: 'CON', uploader: 'a', id: 'x' })).toBe('CON video')
  })

  it('is the id alone with neither', () => {
    expect(linkFileName({ title: '', uploader: '', id: 'C9xK' })).toBe('C9xK')
  })

  it('keeps Instagram’s stand-in title: it names the uploader', () => {
    expect(linkFileName({ title: 'Video by natgeo', uploader: 'natgeo', id: 'C9xK' })).toBe(
      'Video by natgeo',
    )
  })
})
