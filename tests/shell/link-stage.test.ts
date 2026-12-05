import { describe, expect, it } from 'vitest'
import {
  fetchedProgress,
  type LinkSource,
  linkCard,
  linkNeed,
  linkVerb,
  stagedLinkCard,
} from '../../src/shell/link-stage.js'

const URL = 'https://www.instagram.com/reel/C9xKq2LsT4e/'
const facts = {
  title: 'Morning run in Lisbon',
  uploader: 'natgeo',
  seconds: 42,
  site: 'Instagram',
}
const YT = { id: 'yt-dlp' as const, name: 'yt-dlp', bytes: 37_100_000 }
const FF = { id: 'video' as const, name: 'ffmpeg', bytes: 24_900_000 }

describe('linkCard', () => {
  it('shows the link while it is looked up, the dots moving with the tick', () => {
    const looking: LinkSource = { phase: 'looking', url: URL, site: 'Instagram' }
    expect(linkCard(looking)).toEqual({
      name: URL,
      tag: 'Instagram',
      size: '',
      facts: 'Looking up the link',
    })
    expect(linkCard(looking, 2).facts).toBe('Looking up the link ···')
  })

  it('shows the title and uploader once the facts are in, the site as Forge names it', () => {
    const fetching: LinkSource = {
      phase: 'fetching',
      url: URL,
      site: 'Instagram',
      // yt-dlp's extractor key is never shown: it says "Youtube", "Twitter", "Generic".
      facts: { ...facts, site: 'Generic' },
    }
    expect(linkCard(fetching)).toMatchObject({
      name: 'Morning run in Lisbon',
      tag: 'Instagram',
      facts: 'natgeo · 0:42',
    })
  })

  it('shows only the link while tools are needed: the field says the rest', () => {
    expect(linkCard({ phase: 'needs', url: URL, site: 'Instagram', tools: [YT] }).facts).toBe('')
  })
})

describe('linkNeed', () => {
  it('names every tool still needed, and their size together', () => {
    expect(linkNeed({ phase: 'needs', url: URL, site: 'Instagram', tools: [YT, FF] })).toEqual({
      kind: 'needs',
      tools: 'yt-dlp and ffmpeg',
      size: '62 MB',
    })
  })

  it('counts the install in real bytes', () => {
    expect(
      linkNeed({
        phase: 'installing',
        url: URL,
        site: 'Instagram',
        tools: [YT],
        done: 12_400_000,
        total: 37_100_000,
      }),
    ).toMatchObject({ kind: 'installing', tools: 'yt-dlp', got: '12.4', of: '37.1 MB' })
  })

  it('says nothing once it is fetching', () => {
    expect(linkNeed({ phase: 'fetching', url: URL, site: 'X', facts })).toBeUndefined()
  })
})

describe('linkVerb', () => {
  it('is install while tools are needed, the mode once the facts are in, else nothing', () => {
    expect(linkVerb({ phase: 'needs', url: URL, site: 'X', tools: [YT] }, 'edit')).toBe('install')
    expect(linkVerb({ phase: 'looking', url: URL, site: 'X' }, 'edit')).toBeNull()
    expect(linkVerb({ phase: 'fetching', url: URL, site: 'X', facts }, 'edit')).toBe('edit')
  })
})

describe('fetchedProgress', () => {
  it('is the download so far, in Working’s words', () => {
    expect(
      fetchedProgress({
        phase: 'fetching',
        url: URL,
        site: 'X',
        facts,
        fetched: { done: 12_400_000, total: 39_700_000 },
      }),
    ).toEqual({ done: 12_400_000, total: 39_700_000, says: '12.4 of 39.7 MB' })
  })

  it('is nothing before the first byte', () => {
    expect(fetchedProgress({ phase: 'fetching', url: URL, site: 'X', facts })).toBeUndefined()
  })
})

describe('stagedLinkCard', () => {
  it('keeps the site on the edge, the title as the name, the uploader before the facts', () => {
    expect(
      stagedLinkCard(
        { url: URL, site: 'Instagram', title: 'Morning run in Lisbon', uploader: 'natgeo' },
        {
          name: 'Morning run in Lisbon.mp4',
          tag: 'MP4',
          size: '39.7 MB',
          facts: '0:42 · 1280×720 · 30 fps · 39.7 MB',
        },
      ),
    ).toEqual({
      name: 'Morning run in Lisbon',
      tag: 'Instagram',
      size: '39.7 MB',
      facts: 'natgeo · 0:42 · 1280×720 · 30 fps · 39.7 MB',
    })
  })
})
