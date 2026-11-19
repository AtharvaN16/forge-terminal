import { sniffMedia } from './media-sniff.js'

/** How many bytes `unknownKind` wants: enough to find a PDF's header. */
export const UNKNOWN_HEAD_BYTES = 1029

const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0])

/** Tab, newline and carriage return, or printable; a split character at the very end is fine. */
function isText(head: Buffer): boolean {
  for (const byte of head) {
    if (byte === 0x7f || (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d)) {
      return false
    }
  }
  const decoded = new TextDecoder('utf-8').decode(head)
  return !decoded.slice(0, -1).includes('�')
}

/**
 * What a file Forge could not decode is, when its first bytes say it is
 * something Forge has no engine for: a BMP, an SVG, or text (an RTF, HTML,
 * Markdown, a .txt, or text named .jpg). Undefined when it could be one of
 * Forge's own formats, broken, or when nothing can be told: such a file is
 * damaged, not unsupported (invariant 3: by content, never the name).
 */
export function unknownKind(head: Buffer): string | undefined {
  if (head.length === 0) return undefined
  if (head.includes('%PDF-', 0, 'latin1')) return undefined
  if (sniffMedia(head) !== undefined) return undefined
  if (head.subarray(0, 4).equals(ZIP) || head.subarray(0, 4).equals(OLE)) return undefined
  if (head.length >= 26 && head.toString('latin1', 0, 2) === 'BM' && head.readUInt32LE(14) >= 12) {
    return 'a BMP image'
  }
  if (!isText(head)) return undefined
  return /<svg[\s>]/i.test(head.toString('utf8')) ? 'an SVG image' : 'text'
}
