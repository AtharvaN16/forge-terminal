import { deflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** PNG chunks that already say what colours the numbers are. */
const SAYS_COLOUR = new Set(['iCCP', 'sRGB', 'cICP'])

let crcTable: Uint32Array | undefined

/** PNG's CRC-32 (zlib's `crc32` arrives only in Node 22.2; Forge runs on 20). */
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/**
 * Gives a PNG the ICC profile it lacks, without touching its numbers.
 *
 * The boost and cutout tools read a picture's numbers and write numbers back
 * with no profile. A Display P3 photo's numbers, read as sRGB, look duller, so
 * the source's profile goes back on. A PNG that already names its colours,
 * and anything that is not a PNG, is returned as it is.
 */
export function tagPngProfile(png: Buffer, icc: Buffer): Buffer {
  if (png.length < 33 || !png.subarray(0, 8).equals(SIGNATURE)) return png
  for (let at = 8; at + 8 <= png.length; ) {
    const type = png.toString('latin1', at + 4, at + 8)
    if (SAYS_COLOUR.has(type)) return png
    if (type === 'IDAT') break
    at += 12 + png.readUInt32BE(at)
  }
  // After IHDR, which is always first and always 13 bytes: iCCP must come
  // before PLTE and IDAT.
  const afterHeader = 8 + 12 + 13
  const data = Buffer.concat([Buffer.from('icc\0\0', 'latin1'), deflateSync(icc)])
  return Buffer.concat([
    png.subarray(0, afterHeader),
    chunk('iCCP', data),
    png.subarray(afterHeader),
  ])
}
