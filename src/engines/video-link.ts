/**
 * Video links, through yt-dlp (spec 2026-12-04-video-links-design §3;
 * transcribe's YouTube links before it, spec 2026-10-17-transcribe-design
 * §3, §4.3). One run per link: it prints the video's facts before it
 * downloads, then its byte progress, then where the file landed — so the
 * card can show the title while the file is still coming.
 *
 * Transcribe asks for the sound alone (`fetchSound`); home's other modes
 * for the whole video, picture and sound joined into one MP4 by ffmpeg
 * (`fetchVideo`).
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { SignInBrowser } from '../core/browsers.js'
import { guardChild } from '../core/children.js'
import {
  extensionMissing,
  type ForgeError,
  linkSignIn,
  linkSignInBlocked,
  linkUnavailable,
} from '../core/errors.js'
import { linkFileName, siteName } from '../core/links.js'
import { assetFor, catalogEntry, osName } from '../extensions/catalog.js'
import { resolveYtDlp } from '../extensions/own.js'

export interface VideoFacts {
  title: string
  uploader: string
  seconds: number
  /** yt-dlp's name for the site ("Instagram"), when it gives one. */
  site?: string
  /** The site's own id for the video, when given: the name's fallback. */
  id?: string
  /** What the download comes to, exact or estimated, when the site says. */
  bytes?: number
}

export type LinkEvent =
  | { kind: 'facts'; facts: VideoFacts }
  | { kind: 'bytes'; done: number; total: number }
/** The name transcribe's code knows these by. */
export type YouTubeEvent = LinkEvent

export interface FetchedSound {
  path: string
  facts: VideoFacts
  /** Deletes the file and its folder: once it has been used, or if the user leaves. */
  dispose: () => Promise<void>
}
export type FetchedVideo = FetchedSound

export type { SignInBrowser } from '../core/browsers.js'

export interface FetchOptions {
  signal?: AbortSignal
  onEvent?: (e: LinkEvent) => void
  /** The temp folder the file goes in, as soon as it exists (tests check it is gone). */
  onDir?: (dir: string) => void
  /** Borrow this browser's sign-in for the site (spec §5). */
  signIn?: SignInBrowser
}

/** yt-dlp's own words for a video Forge cannot have, in Forge's. Checked against 2026.08.19. */
const KNOWN: [RegExp, string][] = [
  [/private video|this account is private/i, 'This video is private.'],
  [/confirm your age|age-restricted/i, 'This video is age-restricted.'],
  [/members-only|join this channel/i, 'This video is for channel members only.'],
  [/live event will begin|premieres in/i, 'This video has not started yet.'],
  [/unsupported url/i, 'No video at this link.'],
  [/no video formats found|no video could be found|there is no video/i, 'No video in this post.'],
  [/unavailable|has been removed|does not exist|not found|404/i, 'This video is unavailable.'],
]

/** yt-dlp asking for a signed-in browser: Instagram, mostly. Checked against 2026.08.19. */
const SIGN_IN =
  /login required|log in|sign in|logged-in|--cookies|cookies-from-browser|authentication|rate-limit reached/i

/** The browser's cookies could not be read: Safari's need Full Disk Access for the terminal. */
const COOKIES_BLOCKED =
  /operation not permitted|permission ?error|permission denied|could not copy .* cookie|failed to (?:decrypt|read) .*cookies/i

class RunFailed extends Error {}

const siteOf = (url: string) => {
  try {
    return siteName(new URL(url).hostname)
  } catch {
    return 'This site'
  }
}

/**
 * No yt-dlp at all. Where the catalogue has a build, the way forward is the
 * extension; elsewhere (a chip it has no build for) the user's own.
 */
export function ytDlpMissing(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ForgeError {
  const entry = catalogEntry('yt-dlp')
  if (entry !== undefined && assetFor(entry, platform, arch) !== undefined) {
    return extensionMissing('yt-dlp')
  }
  return linkUnavailable(
    `Video links on ${osName(platform)} need yt-dlp on your PATH.`,
    undefined,
    {
      hint: 'Install yt-dlp (https://github.com/yt-dlp/yt-dlp) and put it on your PATH.',
      shellHint: 'Install yt-dlp and put it on your PATH.',
    },
  )
}

/** A link's sound alone, for transcribe. */
export function fetchSound(url: string, opts: FetchOptions = {}): Promise<FetchedSound> {
  return fetchLink(url, { what: 'sound' }, opts)
}

/**
 * A link's video, picture and sound joined by `ffmpeg` into one MP4 named
 * after its title (`linkFileName`), in a temp folder of its own.
 */
export function fetchVideo(
  url: string,
  ffmpeg: string,
  opts: FetchOptions = {},
): Promise<FetchedVideo> {
  return fetchLink(url, { what: 'video', ffmpeg }, opts)
}

type Want = { what: 'sound' } | { what: 'video'; ffmpeg: string }

async function fetchLink(url: string, want: Want, opts: FetchOptions): Promise<FetchedSound> {
  // The user's own yt-dlp when it is new enough, else Forge's (own.ts).
  const yt = await resolveYtDlp()
  if (yt === undefined) throw ytDlpMissing()
  const dir = await mkdtemp(join(tmpdir(), 'forge-link-'))
  opts.onDir?.(dir)
  const dispose = () => rm(dir, { recursive: true, force: true })
  try {
    let got: { path: string; facts: VideoFacts }
    try {
      got = await once(yt.entry, url, dir, want, opts)
    } catch (e) {
      if (!(e instanceof RunFailed)) throw e
      // Not one of the known refusals: most likely the site changed and this
      // yt-dlp is behind. Forge's own copy updates itself (checking its own
      // signatures), then one more try. The user's own copy is theirs: it
      // is never updated behind their back (/extensions has ↵ update).
      if (yt.own) throw couldNot(e)
      await update(yt.entry, opts.signal)
      try {
        got = await once(yt.entry, url, dir, want, opts)
      } catch (again) {
        if (!(again instanceof RunFailed)) throw again
        throw couldNot(again)
      }
    }
    if (want.what === 'video') {
      // Named after the title, so Save as and the output name start from it.
      const named = join(
        dir,
        `${linkFileName({
          title: got.facts.title,
          uploader: got.facts.uploader,
          id: got.facts.id ?? '',
        })}${extname(got.path) || '.mp4'}`,
      )
      if (named !== got.path) await rename(got.path, named)
      got = { ...got, path: named }
    }
    return { ...got, dispose }
  } catch (e) {
    await dispose()
    throw e
  }
}

const couldNot = (e: Error) =>
  linkUnavailable(`yt-dlp could not fetch this video: ${e.message}`, e, {
    title: 'Cannot get this video',
  })

/** The arguments for one run: shared, then the format asked for, then the link. */
export function linkArgs(url: string, dir: string, want: Want, signIn?: SignInBrowser): string[] {
  const format =
    want.what === 'sound'
      ? // TikTok and X send picture and sound in one file only: then that file.
        ['-f', 'bestaudio[ext=m4a]/bestaudio/best', '-o', join(dir, 'sound.%(ext)s')]
      : [
          // An MP4 that plays on any Mac: H.264 and AAC where the site has them,
          // else the best there is, joined and rewrapped as MP4 (spec §3.2).
          '-f',
          'bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[vcodec^=avc1][acodec^=mp4a]/bv*+ba/b',
          '--merge-output-format',
          'mp4',
          '--remux-video',
          'mp4',
          '--ffmpeg-location',
          want.ffmpeg,
          '--concurrent-fragments',
          '4',
          '-o',
          join(dir, 'video.%(ext)s'),
        ]
  return [
    '--js-runtimes',
    `node:${process.execPath}`,
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--progress',
    ...format,
    ...(signIn ? ['--cookies-from-browser', signIn] : []),
    '--print',
    'before_dl:forge-facts %(.{title,uploader,duration,is_live,extractor_key,id,filesize,filesize_approx})j',
    '--progress-template',
    'download:forge-bytes %(info.format_id)s %(progress.downloaded_bytes)s %(progress.total_bytes,progress.total_bytes_estimate)s',
    '--print',
    'after_move:forge-file %(filepath)s',
    '--no-simulate',
    // Never an option, whatever the link says.
    '--',
    url,
  ]
}

/** The facts line's JSON, in Forge's words. */
export function readFacts(f: Record<string, unknown>): VideoFacts {
  const bytes = Number(f.filesize ?? f.filesize_approx)
  return {
    title: String(f.title ?? ''),
    uploader: String(f.uploader ?? ''),
    seconds: Number(f.duration ?? 0),
    ...(typeof f.extractor_key === 'string' && f.extractor_key !== ''
      ? { site: f.extractor_key }
      : {}),
    ...(typeof f.id === 'string' && f.id !== '' ? { id: f.id } : {}),
    ...(Number.isFinite(bytes) && bytes > 0 ? { bytes } : {}),
  }
}

/**
 * Byte progress over a run that may fetch the picture and the sound one
 * after the other: each format's bytes added up, against the facts' size
 * when the site gave one, else against the formats seen so far.
 */
export function byteCounter(expected?: number) {
  const seen = new Map<string, { done: number; total: number }>()
  return (line: string): { done: number; total: number } | undefined => {
    const parts = line.split(' ')
    // Two numbers alone: an older template, one format.
    const [id, d, t] = parts.length >= 3 ? parts : ['', parts[0], parts[1]]
    const done = Number(d)
    const total = Number(t)
    if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return undefined
    seen.set(id ?? '', { done, total })
    let sumDone = 0
    let sumTotal = 0
    for (const s of seen.values()) {
      sumDone += s.done
      sumTotal += s.total
    }
    return { done: sumDone, total: Math.max(sumTotal, expected ?? 0) }
  }
}

function once(
  ytDlp: string,
  url: string,
  dir: string,
  want: Want,
  opts: FetchOptions,
): Promise<{ path: string; facts: VideoFacts }> {
  const { signal } = opts
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('aborted'))
  const args = linkArgs(url, dir, want, opts.signIn)
  return new Promise((resolve, reject) => {
    const child = guardChild(spawn(ytDlp, args, { stdio: ['ignore', 'pipe', 'pipe'] }))
    let facts: VideoFacts | undefined
    let file: string | undefined
    let stderr = ''
    let settled = false
    let count = byteCounter()
    const done = (f: () => void) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      f()
    }
    const onAbort = () => {
      child.kill('SIGKILL')
      done(() => reject(signal?.reason ?? new Error('aborted')))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.startsWith('forge-facts ')) {
        let f: Record<string, unknown>
        try {
          f = JSON.parse(line.slice(12)) as Record<string, unknown>
        } catch {
          return
        }
        if (f.is_live === true) {
          child.kill('SIGKILL')
          done(() =>
            reject(
              linkUnavailable('This is a live stream.', undefined, {
                title: 'Cannot get this video',
              }),
            ),
          )
          return
        }
        facts = readFacts(f)
        count = byteCounter(facts.bytes)
        opts.onEvent?.({ kind: 'facts', facts })
      } else if (line.startsWith('forge-bytes ')) {
        const got = count(line.slice(12))
        if (got) opts.onEvent?.({ kind: 'bytes', ...got })
      } else if (line.startsWith('forge-file ')) file = line.slice(11)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('error', (e) => done(() => reject(new RunFailed(e.message))))
    child.on('close', (code) =>
      done(() => {
        if (code === 0 && facts !== undefined && file !== undefined)
          return resolve({ path: file, facts })
        const error = stderr.match(/ERROR: (?:\[[^\]]*\] )?(?:[\w-]+: )?(.*)/)?.[1]?.trim() ?? ''
        if (opts.signIn && COOKIES_BLOCKED.test(stderr))
          return reject(linkSignInBlocked(opts.signIn))
        const known = KNOWN.find(([re]) => re.test(error))
        if (known)
          return reject(linkUnavailable(known[1], undefined, { title: 'Cannot get this video' }))
        if (SIGN_IN.test(error)) return reject(linkSignIn(siteOf(url), opts.signIn))
        reject(new RunFailed(error || `yt-dlp exited ${code}`))
      }),
    )
  })
}

function update(ytDlp: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = guardChild(spawn(ytDlp, ['--update'], { stdio: 'ignore' }))
    const onAbort = () => child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', () => resolve())
    child.on('close', () => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(signal.reason ?? new Error('aborted'))
      else resolve()
    })
  })
}
