import { resolve } from 'node:path'
import { editsLockedPdfs } from '../engines/pdf-lock.js'
import { actionsFor, convertAction } from './actions/index.js'
import { rasterises, targetIdsFor } from './capabilities.js'
import { type InputFailure, resolveInputs } from './resolve.js'
import type { FormatId, SourceInfo } from './types.js'

/**
 * What a file is and what Forge can do with it (spec §3.3), as data. The CLI
 * prints it as text or `--json`, and the MCP server returns it from
 * `forge_probe`.
 *
 * This is a type alias, not an interface: the MCP SDK types `structuredContent`
 * as an index-signature record, which an interface does not satisfy.
 */
export type ProbeReport = {
  path: string
  kind: SourceInfo['kind']
  /** Detected from content, never from the extension (invariant 3). */
  format: FormatId
  bytes: number
  width?: number
  height?: number
  pages?: number
  encrypted?: boolean
  /** A video's or sound file's length, in seconds. */
  duration?: number
  fps?: number
  /**
   * `targetIdsFor(source)` — includes the file's own format, which recompresses.
   * For an encrypted PDF, only the formats its pages rasterise to.
   */
  targets: FormatId[]
  /**
   * `actionsFor([source])` ids. Merge is never listed: it needs two or more
   * files. For an encrypted PDF, only `convert`, unless this Mac changes
   * locked PDFs (engines/pdf-lock.ts): then the page operations and compress too.
   */
  actions: string[]
}

export function describeSource(
  source: SourceInfo,
  installed: ReadonlySet<string> = new Set(),
): ProbeReport {
  const common = {
    path: resolve(source.path),
    kind: source.kind,
    format: source.format,
    bytes: source.bytes,
  }
  // An encrypted PDF can only be opened with a password, and only the pdfium
  // raster path takes one for a conversion: pdf and docx refuse it with
  // encrypted-source. Its page operations and compress work on a Mac, through
  // Apple's PDFKit. So probe lists just what will work here.
  const locked = source.kind === 'document' && source.encrypted === true
  const edits = locked && editsLockedPdfs()
  const can = {
    targets: targetIdsFor(source).filter((t) => !locked || rasterises(t)),
    actions: actionsFor([source], installed)
      .filter((a) => !locked || a.id === convertAction.id || edits)
      .map((a) => a.id),
  }
  if (source.kind === 'image') {
    return { ...common, width: source.width, height: source.height, ...can }
  }
  if (source.kind === 'media') {
    const f = source.facts
    return {
      ...common,
      ...(f ? { duration: f.duration } : {}),
      ...(f?.video ? { width: f.video.width, height: f.video.height, fps: f.video.fps } : {}),
      ...can,
    }
  }
  // A Word file's page count is the one Word cached when it saved; 0 means it
  // saved none (textutil, Google Docs), so none is said.
  return {
    ...common,
    ...(source.pages > 0 ? { pages: source.pages } : {}),
    encrypted: source.encrypted,
    ...can,
  }
}

/**
 * Probes paths, folders or globs the way a conversion resolves them, and
 * writes nothing. A folder is read one level deep, so probing a folder
 * describes each file in it.
 */
export async function probeFiles(
  patterns: string[],
): Promise<{ probes: ProbeReport[]; failures: InputFailure[] }> {
  const resolved = await resolveInputs(patterns, { recursive: false })
  // Lazy, and only for what is installed: probe lists an extension's action
  // exactly when it would run, never otherwise (spec §5.3).
  const { installedExtensionIds } = await import('../extensions/available.js')
  const installed = await installedExtensionIds()
  return {
    probes: resolved.sources.map((s) => describeSource(s, installed)),
    failures: resolved.failures,
  }
}
