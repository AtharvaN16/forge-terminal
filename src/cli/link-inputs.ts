/**
 * Video links among the CLI's inputs (video links spec §6): each fetched to
 * a temp folder first, then handed on as the file it became. A link that
 * cannot be fetched is that input's failure; the rest still run. Outputs go
 * to the current folder unless -o says, since the download's own folder is
 * deleted afterwards.
 */

import { existsSync } from 'node:fs'
import { sep } from 'node:path'
import type { SignInBrowser } from '../core/browsers.js'
import { type ForgeError, ffmpegMissing, isForgeError, unexpectedError } from '../core/errors.js'
import { linkRefusal, readLink } from '../core/links.js'
import type { InputFailure } from '../core/resolve.js'
import { formatBytes } from '../core/units.js'

/**
 * An input as a link: a web address, or a known site's name — unless a file
 * or folder of that name is here (`x.com` on disk is that file).
 */
export function inputLink(input: string) {
  const link = readLink(input)
  if (link && !/^https?:\/\//i.test(input.trim()) && existsSync(input)) return undefined
  return link
}

/** Whether any input is a link (a video's, or one to refuse): files alone skip all of this. */
export const hasLinks = (inputs: readonly string[]) =>
  inputs.some((i) => inputLink(i) !== undefined)

/** Whether every input is a link: `forge <link>` alone downloads it (or says why not). */
export const allVideoLinks = (inputs: readonly string[]) =>
  inputs.length > 0 && inputs.every((i) => inputLink(i) !== undefined)

export interface FetchedInputs {
  /** The inputs, each link replaced by its downloaded file; refused links left out. */
  inputs: string[]
  failures: InputFailure[]
  /** Where outputs go when -o was not given: the current folder. */
  output: string
  dispose: () => Promise<void>
}

export async function fetchLinkInputs(
  inputs: readonly string[],
  opts: {
    signal?: AbortSignal
    signIn?: SignInBrowser
    cwd?: string
    /** The download so far, in yt-dlp's own bytes; undefined once each is in. */
    onStatus?: (status: string | undefined) => void
  } = {},
): Promise<FetchedInputs> {
  const { findFfmpeg } = await import('../engines/ffmpeg.js')
  const { fetchVideo } = await import('../engines/video-link.js')
  const { loadPreferences } = await import('../config/preferences.js')
  const remembered = (await loadPreferences()).prefs.signIn ?? {}
  const out: string[] = []
  const failures: InputFailure[] = []
  const disposers: Array<() => Promise<void>> = []
  for (const input of inputs) {
    const link = inputLink(input)
    if (link === undefined) {
      out.push(input)
      continue
    }
    const refused = linkRefusal(link)
    if (refused || link.kind !== 'video') {
      failures.push({ path: input, error: refused as ForgeError })
      continue
    }
    try {
      const tools = await findFfmpeg()
      if (!tools) throw ffmpegMissing(link.url)
      const signIn = opts.signIn ?? remembered[link.site]
      opts.onStatus?.('')
      const got = await fetchVideo(link.url, tools.ffmpeg, {
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(signIn ? { signIn } : {}),
        onEvent: (e) => {
          if (e.kind === 'bytes')
            opts.onStatus?.(`${formatBytes(e.done)} of ${formatBytes(e.total)}`)
        },
      }).finally(() => opts.onStatus?.(undefined))
      disposers.push(got.dispose)
      out.push(got.path)
    } catch (e) {
      if (opts.signal?.aborted) throw e
      failures.push({ path: input, error: isForgeError(e) ? e : unexpectedError(e) })
    }
  }
  return {
    inputs: out,
    failures,
    output: `${opts.cwd ?? process.cwd()}${sep}`,
    dispose: async () => {
      await Promise.all(disposers.map((d) => d()))
    },
  }
}
