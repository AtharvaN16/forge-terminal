import type { SourceInfo } from '../types.js'

/**
 * Why a one-PDF page operation does not fit: "PDFs only" when no source is a
 * PDF (merge's own words), "one PDF at a time" when there are several.
 */
export function onePdfReason(sources: SourceInfo[]): string {
  const pdfs = sources.filter((s) => s.kind === 'document' && s.format === 'pdf')
  return pdfs.length === 0 ? 'PDFs only' : 'one PDF at a time'
}
