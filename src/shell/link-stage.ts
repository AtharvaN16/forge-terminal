/**
 * A video link on home in convert, compress or edit (spec
 * 2026-12-04-video-links-design §2): looked up, the tools it needs offered,
 * then downloaded while home holds its card. Once the video is in, it is
 * staged like a dropped file, the link's facts riding along (`StagedLink`)
 * so the card keeps the site, title and uploader. Pure: what each phase
 * shows, nothing drawn.
 */
import { linkFileName } from '../core/links.js'
import { clock } from '../core/transcribe/markdown.js'
import { formatBytes } from '../core/units.js'
import type { VideoFacts } from '../engines/video-link.js'
import type { ExtensionId } from '../extensions/catalog.js'
import { bytesOf } from './components/EditPicker.js'
import type { StagedFile, StagedView } from './stage.js'

/** A tool a link still needs, as the field says it. */
export interface NeededTool {
  id: ExtensionId
  /** "yt-dlp", "ffmpeg". */
  name: string
  bytes: number
}

export type LinkSource =
  | { phase: 'looking'; url: string; site: string }
  | { phase: 'needs'; url: string; site: string; tools: NeededTool[] }
  | {
      phase: 'installing'
      url: string
      site: string
      tools: NeededTool[]
      done: number
      total: number
    }
  | {
      phase: 'fetching'
      url: string
      site: string
      facts: VideoFacts
      /** The download so far. */
      fetched?: { done: number; total: number }
      /** ↵ was pressed before it was in: carry on by itself once it is. */
      go?: boolean
    }

/** What a staged link's card keeps once its video is a file. */
export interface StagedLink {
  url: string
  site: string
  title: string
  uploader: string
}

/** A link's video as Forge names it: the title the file is saved under, hashtags gone. */
export const linkTitle = (facts: VideoFacts) =>
  linkFileName({ title: facts.title, uploader: facts.uploader, id: facts.id ?? '' })

/** Three dots that fill and empty, held to three cells so the line does not shift. */
const pulse = (tick: number) => '·'.repeat([1, 2, 3, 2][tick % 4] as number).padEnd(3)

/**
 * The site as the card's edge says it: Forge's own name for it, from the
 * address ("YouTube", "X", or the host) — never yt-dlp's extractor key, which
 * is "Youtube", "Twitter" or "Generic".
 */
const siteOf = (src: LinkSource) => src.site

/** The card while the link is not yet a file. `tick` animates the look-up; none: still. */
export function linkCard(src: LinkSource, tick?: number): StagedFile {
  const card = (name: string, facts: string): StagedFile => ({
    name,
    tag: siteOf(src),
    size: '',
    facts,
  })
  if (src.phase === 'looking') {
    return card(
      src.url,
      tick === undefined ? 'Looking up the link' : `Looking up the link ${pulse(tick)}`,
    )
  }
  // What the link still needs is said in the field, beside ↵ install.
  if (src.phase === 'needs' || src.phase === 'installing') return card(src.url, '')
  const facts = [src.facts.uploader, src.facts.seconds > 0 ? clock(src.facts.seconds) : '']
    .filter(Boolean)
    .join(' · ')
  return card(linkTitle(src.facts), facts)
}

export function linkView(src: LinkSource, tick?: number): StagedView {
  const file = linkCard(src, tick)
  return { files: [file], headline: file.name, total: file.size, fresh: 0 }
}

/** The tools a link needs, as the field says them: "yt-dlp and ffmpeg". */
export const toolNames = (tools: NeededTool[]) => tools.map((t) => t.name).join(' and ')

/** What the field says in its placeholder's place: the need and its size, then the install. */
export type LinkNeed =
  | { kind: 'needs'; tools: string; size: string }
  | { kind: 'installing'; tools: string; got: string; of: string; done: number; total: number }

export function linkNeed(src: LinkSource | undefined): LinkNeed | undefined {
  if (src?.phase === 'needs') {
    return {
      kind: 'needs',
      tools: toolNames(src.tools),
      size: formatBytes(src.tools.reduce((n, t) => n + t.bytes, 0)),
    }
  }
  if (src?.phase === 'installing') {
    const { got, of } = bytesOf(src.done, src.total)
    return {
      kind: 'installing',
      tools: toolNames(src.tools),
      got,
      of,
      done: src.done,
      total: src.total,
    }
  }
  return undefined
}

/** ↵'s word on home: install, the mode's own verb once the facts are in, else nothing yet. */
export function linkVerb(src: LinkSource, mode: string): string | null {
  if (src.phase === 'needs') return 'install'
  if (src.phase === 'fetching') return mode
  return null
}

/** The download as Working says it: "12.4 of 39.7 MB", or nothing before the first byte. */
export function fetchedProgress(
  src: LinkSource | undefined,
): { done: number; total: number; says: string } | undefined {
  if (src?.phase !== 'fetching' || !src.fetched) return undefined
  const { got, of } = bytesOf(src.fetched.done, src.fetched.total)
  return { done: src.fetched.done, total: src.fetched.total, says: `${got} of ${of}` }
}

/** The staged card for a link's video: the site on the edge, the title, then uploader and the file's facts. */
export function stagedLinkCard(link: StagedLink, file: StagedFile): StagedFile {
  return {
    ...file,
    name: link.title || file.name,
    tag: link.site,
    facts: [link.uploader, file.facts].filter(Boolean).join(' · '),
  }
}
