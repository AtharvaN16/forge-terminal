import type { FormatId, FormatSpec } from './types.js'

export const FORMATS: Record<FormatId, FormatSpec> = {
  jpeg: {
    id: 'jpeg',
    label: 'JPEG',
    extensions: ['.jpg', '.jpeg'],
    hasAlpha: false,
    animatable: false,
    lossy: true,
    hint: 'universal',
    defaultQuality: 82,
  },
  png: {
    id: 'png',
    label: 'PNG',
    extensions: ['.png'],
    hasAlpha: true,
    animatable: false,
    lossy: false,
    hint: 'lossless',
    quantisable: true,
    deep: true,
  },
  webp: {
    id: 'webp',
    label: 'WebP',
    extensions: ['.webp'],
    hasAlpha: true,
    animatable: true,
    lossy: true,
    hint: 'smaller, modern',
    defaultQuality: 80,
  },
  avif: {
    id: 'avif',
    label: 'AVIF',
    extensions: ['.avif'],
    hasAlpha: true,
    // AVIF can hold a sequence, but Sharp's encoder (libvips heifsave) writes
    // one still: handed an animation, it wrote every frame stacked into one
    // tall picture (tests/parity/format-matrix.test.ts, gif → avif). So an
    // animation becomes its first frame, with the warning that says so.
    animatable: false,
    lossy: true,
    hint: 'smallest',
    defaultQuality: 50,
  },
  heic: {
    id: 'heic',
    label: 'HEIC',
    extensions: ['.heic', '.heif'],
    hasAlpha: true,
    animatable: false,
    lossy: true,
    hint: 'Apple photos',
  },
  // Each maker's own format, one id: macOS decodes them all, the raw extension
  // elsewhere (engines/raw.ts), and none is ever written. Extensions only
  // shortlist a folder's files; what a file is comes from its bytes.
  raw: {
    id: 'raw',
    label: 'RAW',
    extensions: [
      '.dng',
      '.cr2',
      '.cr3',
      '.nef',
      '.nrw',
      '.arw',
      '.srf',
      '.sr2',
      '.raf',
      '.orf',
      '.rw2',
      '.rwl',
      '.pef',
      '.srw',
      '.3fr',
      '.fff',
      '.erf',
      '.dcr',
      '.kdc',
      '.mos',
    ],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'camera photos',
  },
  // Video (video spec §2), between heic and gif so the picker's video box
  // reads MP4, HEVC, WebM, GIF. The image formats keep their order.
  mp4: {
    id: 'mp4',
    label: 'MP4',
    extensions: ['.mp4', '.m4v'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'H.264 · AAC',
    media: 'video',
  },
  mov: {
    id: 'mov',
    label: 'MOV',
    extensions: ['.mov', '.qt'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'QuickTime',
    media: 'video',
    keepsOnly: true,
  },
  hevc: {
    id: 'hevc',
    label: 'HEVC',
    extensions: ['.mp4'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'H.265 · AAC',
    media: 'video',
  },
  webm: {
    id: 'webm',
    label: 'WebM',
    extensions: ['.webm'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'VP9 · Opus',
    media: 'video',
  },
  gif: {
    id: 'gif',
    label: 'GIF',
    extensions: ['.gif'],
    hasAlpha: true,
    animatable: true,
    lossy: false,
    hint: 'animation',
    quantisable: true,
    noProfile: true,
    hardAlpha: true,
    media: 'video',
  },
  tiff: {
    id: 'tiff',
    label: 'TIFF',
    extensions: ['.tif', '.tiff'],
    hasAlpha: true,
    animatable: false,
    lossy: false,
    hint: 'archival',
    deep: true,
    paged: true,
  },
  pdf: {
    id: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    hasAlpha: false,
    animatable: false,
    // A PDF container is not lossy. /compress supplies its own quality
    // control; /convert must not show a quality slider for this target.
    lossy: false,
    hint: 'document',
    paged: true,
  },
  docx: {
    id: 'docx',
    label: 'DOCX',
    extensions: ['.docx'],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'Word document',
  },
  doc: {
    id: 'doc',
    label: 'DOC',
    extensions: ['.doc'],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'legacy Word',
  },
  mkv: {
    id: 'mkv',
    label: 'MKV',
    extensions: ['.mkv'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'Matroska',
    media: 'video',
    keepsOnly: true,
  },
  avi: {
    id: 'avi',
    label: 'AVI',
    extensions: ['.avi'],
    hasAlpha: false,
    animatable: true,
    lossy: true,
    hint: 'legacy video',
    media: 'video',
    keepsOnly: true,
  },
  // Sound.
  mp3: {
    id: 'mp3',
    label: 'MP3',
    extensions: ['.mp3'],
    hasAlpha: false,
    animatable: false,
    lossy: true,
    hint: 'plays anywhere',
    media: 'sound',
  },
  m4a: {
    id: 'm4a',
    label: 'M4A',
    extensions: ['.m4a', '.m4b'],
    hasAlpha: false,
    animatable: false,
    lossy: true,
    hint: 'AAC',
    media: 'sound',
  },
  opus: {
    id: 'opus',
    label: 'Opus',
    extensions: ['.opus'],
    hasAlpha: false,
    animatable: false,
    lossy: true,
    hint: 'smallest',
    media: 'sound',
  },
  flac: {
    id: 'flac',
    label: 'FLAC',
    extensions: ['.flac'],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'lossless',
    media: 'sound',
  },
  aiff: {
    id: 'aiff',
    label: 'AIFF',
    extensions: ['.aiff', '.aif', '.aifc'],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'uncompressed',
    media: 'sound',
  },
  wav: {
    id: 'wav',
    label: 'WAV',
    extensions: ['.wav'],
    hasAlpha: false,
    animatable: false,
    lossy: false,
    hint: 'uncompressed',
    media: 'sound',
  },
  ogg: {
    id: 'ogg',
    label: 'OGG',
    extensions: ['.ogg', '.oga'],
    hasAlpha: false,
    animatable: false,
    lossy: true,
    hint: 'Vorbis',
    media: 'sound',
    keepsOnly: true,
  },
}

export const ALL_FORMAT_IDS = Object.keys(FORMATS) as FormatId[]

/**
 * Why a one-picture edit (trim, crop, rotate, deband) is off for a source of
 * several pictures, in the Edit picker's words: a multi-page TIFF has pages,
 * it is not animated.
 */
export function severalPicturesReason(source: { format?: FormatId }): string {
  return source.format && FORMATS[source.format].paged ? 'multi-page' : 'animated'
}

export function formatById(id: string): FormatSpec | undefined {
  return (FORMATS as Record<string, FormatSpec | undefined>)[id.toLowerCase()]
}

/** The formats whose files take `ext` (`.mp4` is MP4's and HEVC's), in FORMATS order. */
export function formatsWithExtension(ext: string): FormatSpec[] {
  const e = ext.toLowerCase()
  return Object.values(FORMATS).filter((f) => f.extensions.includes(e))
}

export function primaryExtension(id: FormatId): string {
  const ext = FORMATS[id].extensions[0]
  if (!ext) throw new Error(`format ${id} declares no extensions`)
  return ext
}

/** Where a quality slider opens for a format with no default of its own (PNG's points, a PDF). */
const FALLBACK_QUALITY = 80

/**
 * The quality a slider opens on for `format`: the user's own when they set
 * one in the config, otherwise the format's own default — the number the CLI
 * encodes at when no --quality is given.
 */
export function openingQuality(format: FormatId | undefined, set: number | undefined): number {
  return set ?? (format ? FORMATS[format].defaultQuality : undefined) ?? FALLBACK_QUALITY
}
