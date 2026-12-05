/**
 * Video links, as typed or pasted on home or passed to the CLI (spec
 * 2026-12-04-video-links-design §2; transcribe's YouTube links before it,
 * spec 2026-10-17-transcribe-design §4.2). Pure: this only reads the text;
 * whether the link holds a video is yt-dlp's to say.
 */
import { type ForgeError, linkUnavailable } from './errors.js'

/**
 * `video`: a link that may hold a video — any web link, since yt-dlp reads
 * thousands of sites and its own fallback reads plain pages; `site` is what
 * the card's edge says until yt-dlp names it. `other`: a web link that
 * names no video Forge can fetch (a YouTube channel, a broken address).
 */
export type Link =
  | { kind: 'video'; url: string; site: string; id?: string }
  | { kind: 'playlist' }
  | { kind: 'other' }

const YOUTUBE = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

/** Sites known by name: their hosts (any subdomain) and how the card says them. */
const SITES: ReadonlyArray<[hosts: string[], name: string]> = [
  [['youtube.com', 'youtu.be'], 'YouTube'],
  [['instagram.com'], 'Instagram'],
  [['tiktok.com'], 'TikTok'],
  [['x.com', 'twitter.com'], 'X'],
  [['facebook.com', 'fb.watch'], 'Facebook'],
  [['vimeo.com'], 'Vimeo'],
  [['reddit.com', 'redd.it'], 'Reddit'],
  [['twitch.tv'], 'Twitch'],
  [['dailymotion.com', 'dai.ly'], 'Dailymotion'],
  [['threads.net'], 'Threads'],
  [['bsky.app'], 'Bluesky'],
  [['linkedin.com'], 'LinkedIn'],
  [['pinterest.com', 'pin.it'], 'Pinterest'],
  [['soundcloud.com'], 'SoundCloud'],
]

const known = (host: string) =>
  SITES.find(([hosts]) => hosts.some((h) => host === h || host.endsWith(`.${h}`)))

/** A host as the card says it: the site's own name when known, else the host without `www.`. */
export function siteName(host: string): string {
  const h = host.toLowerCase()
  return known(h)?.[1] ?? h.replace(/^www\./, '')
}

const youtubeVideo = (id: string | null | undefined): Link | undefined =>
  id && VIDEO_ID.test(id)
    ? { kind: 'video', id, url: `https://www.youtube.com/watch?v=${id}`, site: 'YouTube' }
    : undefined

/**
 * The video or playlist `text` links to; `other` for a web link that names
 * no video; `undefined` when it is not a link at all, so a file name.
 * Without http(s), only a known site's host makes a link: `talk.mp4` and
 * `example.com` are files. A YouTube video opened from a playlist is that
 * video alone: one video per run.
 */
export function readLink(text: string): Link | undefined {
  const raw = text.trim()
  if (raw === '') return undefined
  const web = /^https?:\/\//i.test(raw)
  // Two links pasted together, or a name with spaces: never one link.
  if (/\s/.test(raw)) return web ? { kind: 'other' } : undefined
  let url: URL
  try {
    url = new URL(web ? raw : `https://${raw}`)
  } catch {
    return web ? { kind: 'other' } : undefined
  }
  const host = url.hostname.toLowerCase()
  if (!web && (/^[a-z]+:\/\//i.test(raw) || known(host) === undefined)) return undefined
  if (host === 'youtu.be' || YOUTUBE.has(host)) {
    const [first, second] = url.pathname.split('/').filter(Boolean)
    const found =
      host === 'youtu.be'
        ? youtubeVideo(first)
        : first === 'watch'
          ? youtubeVideo(url.searchParams.get('v'))
          : first === 'shorts' || first === 'live'
            ? youtubeVideo(second)
            : first === 'playlist' && url.searchParams.get('list')
              ? ({ kind: 'playlist' } as const)
              : undefined
    return found ?? { kind: 'other' }
  }
  if (!host.includes('.')) return { kind: 'other' }
  return { kind: 'video', url: web ? raw : `https://${raw}`, site: siteName(host) }
}

/** Why a link cannot be used, or undefined for a video's. */
export function linkRefusal(link: Link | undefined): ForgeError | undefined {
  if (link?.kind === 'playlist') {
    return linkUnavailable('This is a playlist.', undefined, {
      hint: "Pass one video's link.",
      shellHint: "Paste one video's link.",
    })
  }
  if (link?.kind === 'other') {
    return linkUnavailable('This link names no video.', undefined, {
      hint: "Pass a video's link.",
      shellHint: "Paste a video's link.",
    })
  }
  return undefined
}

/** The longest name a link's video is saved under, before its extension. */
const NAME_MAX = 60

/**
 * The name a link's video is saved under (spec §4.3): its title, cut before
 * the first hashtag and at a word to 60 characters, without what a file name
 * cannot hold; `uploader – id` when that leaves nothing.
 */
export function linkFileName(facts: { title: string; uploader: string; id: string }): string {
  const clean = (s: string) =>
    s
      .replace(/[/\\:*?"<>|]/g, '')
      .split('')
      .filter((ch) => ch.charCodeAt(0) >= 32)
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
  let name = clean(facts.title.split(/(?:^|\s)#/)[0] ?? '')
  if ([...name].length > NAME_MAX) {
    const cut = [...name].slice(0, NAME_MAX + 1).join('')
    const space = cut.lastIndexOf(' ')
    name = (space > 0 ? cut.slice(0, space) : [...name].slice(0, NAME_MAX).join('')).trim()
  }
  // Names Windows keeps for devices: a file can never be called them.
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) return `${name} video`
  if (name !== '') return name
  const uploader = clean(facts.uploader)
  const id = clean(facts.id)
  return uploader && id ? `${uploader} – ${id}` : uploader || id || 'video'
}
