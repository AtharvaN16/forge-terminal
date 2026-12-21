import { isAbsolute } from 'node:path'
import * as z from 'zod'
import type { PageOpIntent } from '../cli/args.js'
import { DEFAULT_PREFERENCES } from '../config/preferences.js'
import { type OptionSpec, PAGE_ACTIONS, rotateAction, splitAction } from '../core/actions/index.js'
import { writableFormats } from '../core/capabilities.js'
import type {
  FormatsJson,
  PaletteJson,
  ProbeJson,
  RunJson,
  ScaleJson,
} from '../core/report-data.js'
import { RESIZE_MAX } from '../core/resize.js'
import type { DocumentInfo, FormatId, ResizeSpec } from '../core/types.js'

/**
 * Input and output schemas for the seven tools, each written once (spec §3.5).
 * Wherever an option already exists as an `OptionSpec` in `core/actions/`,
 * the allowed values are read from it. That way the shell, the CLI and MCP
 * cannot offer different choices.
 */

function selectValues(specs: OptionSpec[], id: string): string[] {
  const spec = specs.find((s) => s.id === id)
  if (spec?.kind !== 'select') throw new Error(`no select option "${id}"`)
  return spec.choices.map((c) => c.value)
}

/**
 * A stand-in PDF. It exists only so `splitAction.options()` will describe its
 * modes. It is never planned or run.
 */
const ANY_PDF: DocumentInfo = {
  kind: 'document',
  path: '/forge.pdf',
  format: 'pdf',
  bytes: 0,
  pages: 2,
  encrypted: false,
}

/** Every format some engine writes (invariant 2). */
export const TARGETS = writableFormats() as [FormatId, ...FormatId[]]

/** The page operations: every action that is about pages. */
export const PAGE_OPS = PAGE_ACTIONS.map((a) => a.id) as [
  PageOpIntent['action'],
  ...PageOpIntent['action'][],
]

export const ROTATE_DEGREES = selectValues(
  rotateAction.options([ANY_PDF], {}, DEFAULT_PREFERENCES),
  'degrees',
).map(Number)

export const SPLIT_MODES = selectValues(
  splitAction.options([ANY_PDF], {}, DEFAULT_PREFERENCES),
  'mode',
)

/**
 * The split modes this schema can express. Each mode carries its own fields,
 * so the union is written out, and `tests/mcp/schemas.test.ts` holds it equal
 * to `SPLIT_MODES`.
 */
export const SPLIT_SPEC_MODES = ['every-page', 'every-n', 'points'] as const

const absolutePath = z
  .string()
  .refine(isAbsolute, 'must be an absolute path')
  .describe('An absolute path.')

const paths = z.array(absolutePath).min(1)

/** Files, or video links (video links spec §6): each link is downloaded first. */
const pathsOrLinks = z
  .array(
    z
      .string()
      .refine(
        (s) => isAbsolute(s) || /^https?:\/\//i.test(s),
        'must be an absolute path or a link',
      ),
  )
  .min(1)

/**
 * Every schema here keeps to the JSON Schema all providers accept: no unions,
 * no constants, no numbers in `enum`. Gemini refuses those, Codex reads only a
 * plain subset, and one tool outside it fails every request that carries
 * Forge's tools. Where a rule needs more ("n only with every-n"), the schema
 * checks it here and the description says it. `tests/mcp/server.test.ts`
 * holds every tool to that subset.
 */

/** The shape the page operations take, which the plain schema below is read into. */
export type SplitIntent = NonNullable<PageOpIntent['split']>

export const SplitSpec = z
  .object({
    mode: z.enum(SPLIT_SPEC_MODES).describe('every-page, every-n or points.'),
    n: z.number().int().min(1).optional().describe('every-n only: pages per file.'),
    after: z
      .array(z.number().int().min(1))
      .min(1)
      .optional()
      .describe('points only: cut after these pages (1-based).'),
  })
  .superRefine((s, ctx) => {
    const wants: readonly string[] = { 'every-page': [], 'every-n': ['n'], points: ['after'] }[
      s.mode
    ]
    for (const field of ['n', 'after'] as const) {
      const given = s[field] !== undefined
      if (given !== wants.includes(field)) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: given
            ? `${field} does not go with mode ${s.mode}.`
            : `mode ${s.mode} needs ${field}.`,
        })
      }
    }
  })
  .describe(
    'How to split: { mode: "every-page" }, { mode: "every-n", n } or { mode: "points", after: [pages] }.',
  )

/** The checked plain split, as the page operations take it. */
export function splitIntent(s: z.infer<typeof SplitSpec>): SplitIntent {
  if (s.mode === 'every-n') return { mode: 'every-n', n: s.n ?? 1 }
  if (s.mode === 'points') return { mode: 'points', after: s.after ?? [] }
  return { mode: 'every-page' }
}

const ResizeSpecIn = z
  .object({
    percent: z.number().min(1).max(RESIZE_MAX).optional(),
    width: z.number().int().min(1).optional(),
    height: z.number().int().min(1).optional(),
  })
  .refine((r) => [r.percent, r.width, r.height].filter((v) => v !== undefined).length === 1, {
    message: 'Give exactly one of percent, width or height.',
  })

/** The checked plain resize, as the engines take it. */
export function resizeSpec(r: z.infer<typeof ResizeSpecIn>): ResizeSpec {
  if (r.percent !== undefined) return { percent: r.percent }
  if (r.width !== undefined) return { width: r.width }
  return { height: r.height ?? 1 }
}

export const ProbeInput = z.object({
  paths: paths.describe('Absolute paths of files (or folders) to inspect.'),
})

export const FormatsInput = z.object({})

export const ConvertInput = z.object({
  paths: pathsOrLinks.describe(
    'Absolute paths of files, folders or globs to convert, or video links (YouTube, Instagram, TikTok…), downloaded first; a link’s result is saved to Downloads.',
  ),
  to: z
    .enum(TARGETS)
    .optional()
    .describe(
      'Target format id. Use "jpeg" for JPG. Required, except with trim, crop or resize, which keep each image\'s own format when it is omitted.',
    ),
  output: absolutePath
    .optional()
    .describe('A folder (or, for one input, a file) to write to. Default: beside each source.'),
  quality: z.number().int().min(1).max(100).optional().describe('For lossy targets, 1-100.'),
  dpi: z
    .number()
    .int()
    .min(36)
    .max(600)
    .optional()
    .describe('PDF → image resolution. Default 150.'),
  pages: z.string().optional().describe('PDF → image page selection, e.g. "3-7,12". Default all.'),
  background: z
    .string()
    .optional()
    .describe('Fill colour when transparency must be flattened. Default #ffffff.'),
  keepMetadata: z.boolean().optional().describe('Keep EXIF and GPS data. Default false.'),
  password: z.string().optional().describe('Password for an encrypted PDF. Never echoed back.'),
  overwrite: z
    .boolean()
    .optional()
    .describe('Replace existing outputs. Default false — only when the user asked.'),
  recursive: z.boolean().optional().describe('Descend into subfolders of a folder input.'),
  trim: z
    .boolean()
    .optional()
    .describe(
      'Images only: cut transparent or solid-colour edges, writing name-trimmed. Keeps the format unless `to` is given. Refused for animated images and when nothing would be trimmed (unless also resizing).',
    ),
  crop: z
    .string()
    .optional()
    .describe(
      'Images only: cut to a shape W:H (e.g. "1:1", "4:5", "16:9", "9:16"; whole numbers 1-100), the largest box that fits, placed to keep the subject; writes name-cropped-1x1, or name-cropped-1x1-<W>x<H> with resize, which then applies to the cropped image. Keeps the format unless `to` is given. Refused for animated images and when the image already has that shape (unless also resizing). Not with trim.',
    ),
  resize: ResizeSpecIn.optional().describe(
    'Images only: resize to { percent } of the size (1-200), or an exact { width } or { height } with the other side following; exactly one of the three. Writes name-<W>x<H>; with trim, name-trimmed-<50pct|1200w|900h>. Keeps the format unless `to` is given. No side over 16384 px, no more than 100 MP.',
  ),
  sharpen: z
    .boolean()
    .optional()
    .describe(
      'Images only: sharpen at the same size with the optional boost extension, writing name-sharp. `to` is then the output format. Fails with extension-missing when it is not installed; the fix is `forge extensions add boost`.',
    ),
  boost: z
    .number()
    .int()
    .min(2)
    .max(4)
    .optional()
    .describe(
      'Images only: enlarge 2, 3 or 4 times with the optional boost extension, writing name-2x / name-3x / name-4x. `to` is then the output format (png keeps transparency). Fails with extension-missing when it is not installed; the fix is `forge extensions add boost`. 3 needs boost 1.1.0 or later: an older install fails with extension-outdated, fixed by the same command; while no released boost makes 3 it fails with invalid-arguments naming the factors that work.',
    ),
  removeBackground: z
    .boolean()
    .optional()
    .describe(
      'Images only: cut out the subject with the optional remove-background extension, writing name-cutout. `to` must carry transparency (png, webp, avif, tiff). Fails with extension-missing when it is not installed; the fix is `forge extensions add remove-background`.',
    ),
})

export const CompressInput = z
  .object({
    paths: pathsOrLinks.describe(
      'Absolute paths of files to compress, or video links, downloaded first; a link’s result is saved to Downloads.',
    ),
    quality: z.number().int().min(1).max(100).optional().describe('Compress to this quality.'),
    maxSize: z.string().optional().describe('Compress until it fits, e.g. "500kb" or "2mb".'),
    dpi: z.number().int().min(36).max(600).optional().describe('For a PDF: image resolution.'),
    output: absolutePath.optional().describe('A folder or file to write to.'),
    password: z
      .string()
      .optional()
      .describe('Password for an encrypted PDF (on a Mac). Never echoed back.'),
    overwrite: z.boolean().optional().describe('Replace existing outputs. Default false.'),
  })
  .refine((a) => (a.quality === undefined) !== (a.maxSize === undefined), {
    message: 'Give exactly one of quality or maxSize.',
  })

export const ClipInput = z
  .object({
    to: z
      .enum(TARGETS)
      .optional()
      .describe("Convert to this format id. Default: compress, keeping the image's own format."),
    quality: z.number().int().min(1).max(100).optional().describe('Compress to this quality.'),
    maxSize: z.string().optional().describe('Compress until it fits, e.g. "500kb".'),
    save: absolutePath.optional().describe('Also write the result into this folder.'),
    undo: z
      .boolean()
      .optional()
      .describe('Put the last original back instead. Takes no other argument.'),
  })
  .refine((a) => !(a.quality !== undefined && a.maxSize !== undefined), {
    message: 'Give at most one of quality or maxSize.',
  })
  .refine((a) => !a.undo || Object.keys(a).every((k) => k === 'undo'), {
    message: 'undo takes no other argument.',
  })

export const PdfInput = z.object({
  op: z.enum(PAGE_OPS).describe('The page operation.'),
  paths: paths.describe(
    'Absolute PDF paths. merge takes two or more, in order; the others take one.',
  ),
  pages: z.string().optional().describe('extract / delete: which pages, e.g. "3-7,12".'),
  separate: z.boolean().optional().describe('extract: one file per page.'),
  degrees: z
    .number()
    .int()
    .refine((d) => ROTATE_DEGREES.includes(d), {
      message: `degrees must be ${ROTATE_DEGREES.join(', ')}.`,
    })
    .optional()
    .describe(`rotate: degrees clockwise, one of ${ROTATE_DEGREES.join(', ')}.`),
  split: SplitSpec.optional(),
  password: z
    .string()
    .optional()
    .describe('Password for an encrypted PDF (on a Mac). Never echoed back.'),
  overwrite: z.boolean().optional().describe('Replace existing outputs. Default false.'),
})

export type ProbeArgs = z.infer<typeof ProbeInput>
export type ConvertArgs = z.infer<typeof ConvertInput>
export type CompressArgs = z.infer<typeof CompressInput>
export type ClipArgs = z.infer<typeof ClipInput>
export type PdfArgs = z.infer<typeof PdfInput>

// Outputs: the §3.2 / §3.3 documents. Strict, so that a field added in
// report-data.ts without being added here fails tests/mcp/schemas.test.ts
// rather than a client.
const FailureOut = z.strictObject({
  path: z.string().optional(),
  code: z.string(),
  title: z.string(),
  detail: z.string(),
  hint: z.string().optional(),
})

const ResultOut = z.strictObject({
  op: z.string(),
  source: z.string(),
  sources: z.array(z.string()),
  outputs: z.array(z.string()),
  inputBytes: z.number(),
  outputBytes: z.number(),
  warnings: z.array(z.strictObject({ code: z.string(), message: z.string() })),
})

export const RunOutput = z.strictObject({
  forge: z.string(),
  ok: z.boolean(),
  results: z.array(ResultOut),
  failures: z.array(FailureOut),
})

export const ClipOutput = RunOutput.extend({
  clipboard: z.enum(['placed', 'changed', 'restored']).optional(),
  saved: z.string().optional(),
})

export const ProbeOutput = z.strictObject({
  forge: z.string(),
  ok: z.boolean(),
  probes: z.array(
    z.strictObject({
      path: z.string(),
      kind: z.enum(['image', 'document', 'media']),
      format: z.string(),
      bytes: z.number(),
      width: z.number().optional(),
      height: z.number().optional(),
      pages: z.number().optional(),
      encrypted: z.boolean().optional(),
      duration: z.number().optional(),
      fps: z.number().optional(),
      targets: z.array(z.string()),
      actions: z.array(z.string()),
    }),
  ),
  failures: z.array(FailureOut),
})

export const FormatsOutput = z.strictObject({
  forge: z.string(),
  ok: z.boolean(),
  formats: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      extensions: z.array(z.string()),
      read: z.boolean(),
      write: z.boolean(),
      lossy: z.boolean(),
    }),
  ),
  failures: z.array(FailureOut),
})

/** Colour (colour spec §7.2). Read-only, like `forge_probe`. */
const Hex = z
  .string()
  .describe(
    'A colour: #RRGGBB, #RGB (or without the #), rgb(), hsl(), oklch(), or a CSS or common colour name',
  )

/** The card as forge's app copies it with c (colour spec §7.2). */
const CardOut = {
  svg: z
    .boolean()
    .optional()
    .describe('Also return the SVG card of swatches as text, which Figma pastes as layers'),
  copy: z
    .boolean()
    .optional()
    .describe(
      "Put the SVG card on the user's clipboard, replacing what is there, ready to paste into Figma. Only when the user wants it copied",
    ),
}

export const PaletteInput = z.object({
  path: absolutePath.describe('An image file (absolute path): a photo, a screenshot or artwork'),
  inside: Hex.optional().describe('Show the shades of the palette colour nearest this one'),
  ...CardOut,
})
export const ScaleInput = z.object({ colour: Hex, ...CardOut })
export const CardInput = z.object({
  title: z.string().min(1).describe("The card's heading, e.g. the palette's name"),
  subtitle: z.string().optional().describe('The grey line under the title. Default: "N colours"'),
  colours: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .describe('Shown under the swatch and used as its layer name, e.g. blue-600 or blue/600'),
        colour: Hex,
      }),
    )
    .min(1)
    .describe('The colours, in the order they should appear'),
  theme: z.enum(['light', 'dark']).optional().describe("The card's background. Default: light"),
  copy: CardOut.copy,
})
export type PaletteArgs = z.infer<typeof PaletteInput>
export type ScaleArgs = z.infer<typeof ScaleInput>
export type CardArgs = z.infer<typeof CardInput>

export const PaletteOutput = z.strictObject({
  forge: z.string(),
  ok: z.boolean(),
  palette: z.strictObject({
    source: z.string(),
    inside: z.string().optional(),
    colours: z.array(
      z.strictObject({ hex: z.string(), rgb: z.string(), oklch: z.string(), share: z.number() }),
    ),
  }),
  failures: z.array(FailureOut),
})

export const ScaleOutput = z.strictObject({
  forge: z.string(),
  ok: z.boolean(),
  scale: z.strictObject({
    reference: z.string(),
    steps: z.array(
      z.strictObject({
        step: z.number(),
        hex: z.string(),
        oklch: z.string(),
        white: z.number(),
        black: z.number(),
      }),
    ),
  }),
  failures: z.array(FailureOut),
})

/** Transcribe and read text (transcribe spec §4.5, extract-text spec §3.5). */
const sourceOf = z
  .string()
  .refine((s) => isAbsolute(s) || /^https?:\/\//i.test(s), 'must be an absolute path or a link')
const textOut = {
  language: z
    .string()
    .optional()
    .describe("The language, when it is not this computer's own: hi, fr-FR"),
  format: z
    .enum(['md', 'docx', 'pdf', 'txt'])
    .optional()
    .describe(
      'The file written: Markdown (default), Word, PDF or text. The reply is Markdown either way',
    ),
  output: absolutePath
    .optional()
    .describe(
      "A folder (ending in /) or a file to write. Default: beside the source; for a link, Forge's default folder",
    ),
  overwrite: z.boolean().optional().describe('Replace a file of that name. Default: refuse'),
}
export const TranscribeInput = z.object({
  source: sourceOf.describe(
    'A video or sound file (absolute path) or a video link (YouTube, Instagram, TikTok…). A picture or PDF is read for its text instead',
  ),
  to: z
    .enum(['all', 'notes', 'transcript'])
    .optional()
    .describe(
      'all (default): summary, notes and transcript; notes: no transcript; transcript: no notes. Notes need Apple Intelligence',
    ),
  detail: z
    .enum(['brief', 'standard', 'detailed'])
    .optional()
    .describe('How much the notes say. Default: standard'),
  ...textOut,
})
export const ReadTextInput = z.object({
  path: absolutePath.describe('A picture, screenshot, scan or PDF (absolute path)'),
  ...textOut,
})
export type TranscribeArgs = z.infer<typeof TranscribeInput>
export type ReadTextArgs = z.infer<typeof ReadTextInput>

/**
 * Each output schema takes everything core returns: every value it allows and
 * every key, nested. A kind or field core gains without a change here fails
 * `npm run typecheck` rather than a client, since a strict schema refuses a
 * key it does not list.
 */
type Covers<C, S> = C extends readonly (infer CI)[]
  ? S extends readonly (infer SI)[]
    ? Covers<CI, SI>
    : false
  : C extends object
    ? [Exclude<keyof C, keyof S>] extends [never]
      ? [
          { [K in keyof C & keyof S]-?: Covers<NonNullable<C[K]>, NonNullable<S[K]>> }[keyof C &
            keyof S],
        ] extends [true | never]
        ? true
        : false
      : false
    : true
type Takes<S, C> = [C] extends [S] ? Covers<C, S> : false
function takes<_T extends true>(): void {}
takes<Takes<z.infer<typeof RunOutput>, RunJson>>()
takes<Takes<z.infer<typeof ProbeOutput>, ProbeJson>>()
takes<Takes<z.infer<typeof FormatsOutput>, FormatsJson>>()
takes<Takes<z.infer<typeof PaletteOutput>, PaletteJson>>()
takes<Takes<z.infer<typeof ScaleOutput>, ScaleJson>>()
