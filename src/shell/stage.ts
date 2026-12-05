import type { FolderScan } from '../core/folder.js'
import { FORMATS } from '../core/formats.js'
import { mediaFacts } from '../core/media.js'
import type { InputFailure } from '../core/resolve.js'
import type { SourceInfo } from '../core/types.js'
import { formatBytes } from '../core/units.js'
import { displayName } from '../utils/display-path.js'
import { type StagedLink, stagedLinkCard } from './link-stage.js'
import type { ShellMode } from './theme.js'
import { folderFacts } from './watch-art.js'

export interface Stage {
  sources: SourceInfo[]
  failures: InputFailure[]
  /**
   * A dropped folder, read whole (`scanFolder`): in convert mode it is one
   * thing on home — the folder's card — and ↵ converts it, then watches it.
   * Gone as soon as anything else joins the stage.
   */
  folder?: FolderScan
  /**
   * The link the one staged video was downloaded from (video links spec
   * §2): its card keeps the site, title and uploader, edit offers Download,
   * and Save as has no Same location. Gone as soon as anything joins it.
   */
  link?: StagedLink
}

/** A folder dropped onto an empty home: its files, and the folder itself. */
export function folderStage(scan: FolderScan): Stage {
  return { sources: scan.sources, failures: scan.failures, folder: scan }
}

export function emptyStage(): Stage {
  return { sources: [], failures: [] }
}

export function clearStage(): Stage {
  return emptyStage()
}

/**
 * Drops accumulate.
 *
 * Building a merge list means adding files one at a time, so a second drop
 * has to append rather than replace. Converting `a.jpg` and then dropping
 * `b.jpg` still starts fresh, because completing an action clears the stage —
 * that is where the replace behaviour lives, not here.
 */
export function addToStage(stage: Stage, sources: SourceInfo[], failures: InputFailure[]): Stage {
  const seen = new Set(stage.sources.map((s) => s.path))
  const added = sources.filter((s) => !seen.has(s.path))
  return {
    sources: [...stage.sources, ...added],
    failures: [...stage.failures, ...failures],
  }
}

export function stageSummary(stage: Stage): string {
  const { sources } = stage
  const bytes = sources.reduce((n, s) => n + s.bytes, 0)
  const pages = sources.reduce((n, s) => n + (s.kind === 'document' ? s.pages : 0), 0)
  const parts = [`${sources.length} ${sources.length === 1 ? 'file' : 'files'}`]
  if (pages > 0) parts.push(`${pages} ${pages === 1 ? 'page' : 'pages'}`)
  parts.push(formatBytes(bytes))
  return parts.join(' · ')
}

/** One staged file as the drop zone draws it. */
export interface StagedFile {
  name: string
  /** The format's label, for the card's top edge: "PNG", "PDF". */
  tag: string
  size: string
  /** The card's second row: "2756×774 · 122 KB · transparent". */
  facts: string
}

/**
 * What the drop zone shows for the stage
 * (docs/superpowers/specs/2026-10-11-forge-drop-zone-design.md).
 */
export interface StagedView {
  files: StagedFile[]
  /** The list's headline: "3 images", "3 PDFs", "8 files". */
  headline: string
  /** Every staged file's size together. */
  total: string
  /** How many of the last `files` arrived in the latest drop and wear the band; 0 for none. */
  fresh: number
  /** A folder, in convert mode: drawn as the folder's card, its name in the edge. */
  folder?: { name: string; lines: string[] }
}

const allPdf = (sources: SourceInfo[]) => sources.every((s) => s.format === 'pdf')

/** Several files' card edge: the format they share ("PNG ×12"), or "MIXED ×12". */
export function batchTag(sources: SourceInfo[]): string {
  const [first] = sources
  const same = first !== undefined && sources.every((s) => s.format === first.format)
  return `${same ? FORMATS[first.format].label : 'MIXED'} ×${sources.length}`
}

/** The modes that take several files, or a folder, as one batch. */
export const batchMode = (mode: ShellMode | undefined): mode is 'convert' | 'compress' | 'edit' =>
  mode === 'convert' || mode === 'compress' || mode === 'edit'

/** A source's facts, as the file card says them. */
export function cardFacts(source: SourceInfo): string {
  if (source.kind === 'media') return mediaFacts(source)
  return (
    source.kind === 'image'
      ? [
          `${source.width}×${source.height}`,
          formatBytes(source.bytes),
          // Only claimed when the source genuinely carries alpha — saying
          // "transparent" about an opaque JPEG would be a plain lie about the file.
          ...(source.hasAlpha ? ['transparent'] : []),
        ]
      : [
          // 0 means "unknown" (a `.doc` file, or a `.docx` that never cached a
          // page count) — showing "0 pages" would read as a real, wrong fact.
          ...(source.pages > 0 ? [`${source.pages} pages`] : []),
          formatBytes(source.bytes),
        ]
  ).join(' · ')
}

export function stagedView(stage: Stage, fresh: number, mode?: ShellMode): StagedView {
  const { sources, folder } = stage
  const noun = sources.every((s) => s.kind === 'image')
    ? 'images'
    : allPdf(sources)
      ? 'PDFs'
      : 'files'
  const card = (s: SourceInfo): StagedFile => ({
    name: displayName(s.path),
    tag: FORMATS[s.format].label,
    size: formatBytes(s.bytes),
    facts: cardFacts(s),
  })
  const { link } = stage
  return {
    files: sources.map((s) =>
      link && sources.length === 1 ? stagedLinkCard(link, card(s)) : card(s),
    ),
    headline: `${sources.length} ${noun}`,
    total: formatBytes(sources.reduce((n, s) => n + s.bytes, 0)),
    fresh: Math.max(0, Math.min(fresh, sources.length)),
    ...(folder && batchMode(mode)
      ? {
          folder: {
            name: displayName(folder.dir),
            lines: folderFacts({
              kinds: folder.kinds,
              bytes: folder.bytes,
              files: folder.paths.length,
            }),
          },
        }
      : {}),
  }
}

/** The one row under the home field while something is staged, if any. */
export type UnderField =
  | { kind: 'left-out'; count: number; name: string; reason: string; more: number }
  | { kind: 'note'; text: string }

/**
 * Files that could not be read (R1, in `fail` red). Several files are one
 * batch in convert, compress and edit, so nothing else is said under the field.
 */
export function underField(stage: Stage, _mode: ShellMode): UnderField | undefined {
  const [first] = stage.failures
  if (first) {
    return {
      kind: 'left-out',
      count: stage.failures.length,
      name: displayName(first.path),
      reason: first.error.title.toLowerCase(),
      more: stage.failures.length - 1,
    }
  }
  return undefined
}

/**
 * What ↵ does on a home holding the stage, as the key row's word: the mode's
 * own verb for one file, "pdf" for several PDFs in pdf mode, and nothing for
 * several otherwise — until batch conversion exists.
 */
export function stagedVerb(stage: Stage, mode: ShellMode): string | null {
  // A folder is one thing: converted or compressed, then watched; several
  // files are one batch.
  if (batchMode(mode) && (stage.folder || stage.sources.length > 1)) return mode
  if (stage.sources.length === 1) return mode
  if (mode === 'pdf' && stage.sources.length > 1 && allPdf(stage.sources)) return 'pdf'
  return null
}
