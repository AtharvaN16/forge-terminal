/**
 * The characters XML 1.0 cannot hold at all, escaped or not: the C0 controls
 * other than tab, line feed and carriage return, U+FFFE and U+FFFF, and half a
 * surrogate pair. Text read out of a PDF can carry any of them, and one is
 * enough for Word, a browser or a plist reader to refuse the whole file.
 */
const ILLEGAL = /[^\P{Cc}\t\n\r\u{7F}-\u{9F}]|[\u{FFFE}\u{FFFF}]|\p{Cs}/gu

/** The text without the characters XML (and so HTML, SVG, a plist, a .docx) cannot hold. */
export function xmlLegal(text: string): string {
  return text.replace(ILLEGAL, '')
}
