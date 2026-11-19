/**
 * YouTube links, as typed or pasted into transcribe (spec
 * 2026-10-17-transcribe-design §4.2). Pure: this only reads the text; whether
 * the video exists is yt-dlp's to say.
 */
import { type ForgeError, linkUnavailable } from '../errors.js'

/** `other`: a web link, or a YouTube one, that names no video Forge can fetch. */
export type Link =
  | { kind: 'video'; id: string; url: string }
  | { kind: 'playlist' }
  | { kind: 'other' }

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

const video = (id: string | null | undefined): Link | undefined =>
  id && VIDEO_ID.test(id)
    ? { kind: 'video', id, url: `https://www.youtube.com/watch?v=${id}` }
    : undefined

/**
 * The YouTube video or playlist `text` names; `other` for any other http(s)
 * link, or a YouTube one that names no video; `undefined` when it is not a
 * link at all, so a file name. A video opened from a playlist is that video
 * alone: one video per run.
 */
export function readLink(text: string): Link | undefined {
  const raw = text.trim()
  if (raw === '') return undefined
  const web = /^https?:\/\//i.test(raw)
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return web ? { kind: 'other' } : undefined
  }
  const host = url.hostname.toLowerCase()
  const youtube = host === 'youtu.be' || HOSTS.has(host)
  // Without http(s), only YouTube's own hosts make a link: `talk.mp4` is a file.
  if (!youtube) return web ? { kind: 'other' } : undefined
  const [first, second] = url.pathname.split('/').filter(Boolean)
  const found =
    host === 'youtu.be'
      ? video(first)
      : first === 'watch'
        ? video(url.searchParams.get('v'))
        : first === 'shorts' || first === 'live'
          ? video(second)
          : first === 'playlist' && url.searchParams.get('list')
            ? ({ kind: 'playlist' } as const)
            : undefined
  return found ?? { kind: 'other' }
}

/** Why a link cannot be transcribed, or undefined for a video's. */
export function linkRefusal(link: Link | undefined): ForgeError | undefined {
  if (link?.kind === 'playlist') {
    return linkUnavailable('This is a playlist.', undefined, {
      hint: "Pass one video's link.",
      shellHint: "Paste one video's link.",
    })
  }
  if (link?.kind === 'other') {
    return linkUnavailable('This is not a YouTube video link.', undefined, {
      hint: "Pass a file, or a YouTube video's link.",
      shellHint: "Paste a file, or a YouTube video's link.",
    })
  }
  return undefined
}
