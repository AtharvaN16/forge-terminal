import { mergeOutputPath, placeOutput } from '../output-path.js'
import type { Job, SourceInfo } from '../types.js'
import { answer } from './destination.js'
import type { Action } from './index.js'

// Page operations are pdf-only — a docx/doc has no fixed page tree to
// merge, split, extract from, delete from, or rotate.
const documents = (sources: SourceInfo[]) =>
  sources.filter((s) => s.kind === 'document' && s.format === 'pdf')

export const mergeAction: Action = {
  id: 'merge',
  label: 'Merge',
  verb: 'Merging',
  hint: 'several files into one',
  appliesTo: (sources) =>
    documents(sources).length >= 2 && documents(sources).length === sources.length,
  unavailable: (sources) =>
    documents(sources).length !== sources.length ? 'PDFs only' : 'needs 2+ files',
  options: () => [],
  plan(sources, values): Job[] {
    const output = placeOutput(
      mergeOutputPath(sources.map((s) => s.path)),
      answer(values.destination),
      answer(values.name),
    )
    return [{ op: 'merge', sources, outputs: [output] }]
  },
}

/**
 * What `--merge` takes: two or more files, each a PDF or a picture, a
 * picture becoming one page (QA 05 #3). The hub's Merge stays PDFs only
 * (`mergeAction.appliesTo`); pictures reach one PDF in the app by the offer
 * after a batch converts them (phase 4a spec §7).
 */
export const mergesToPdf = (sources: SourceInfo[]): boolean =>
  sources.length >= 2 &&
  sources.every((s) => s.kind === 'image' || (s.kind === 'document' && s.format === 'pdf'))
