import { boostOverLimit } from './extension-targets.js'
import type { ResizeSpec } from './types.js'

/**
 * The size arithmetic of Resize (spec 2026-10-12), apart from `resize.ts`
 * because the image engine needs it and `resize.ts` reaches the capability
 * graph, which reaches the engines. Re-exported from `resize.ts`.
 */

export interface Size {
  width: number
  height: number
}

const px = (n: number) => Math.max(1, Math.round(n))

/** The size `spec` gives `from`, the shape always kept. */
export function resizedSize(from: Size, spec: ResizeSpec): Size {
  if ('percent' in spec) {
    return {
      width: px((from.width * spec.percent) / 100),
      height: px((from.height * spec.percent) / 100),
    }
  }
  if ('width' in spec)
    return { width: px(spec.width), height: px((from.height * spec.width) / from.width) }
  return { width: px((from.width * spec.height) / from.height), height: px(spec.height) }
}

/**
 * The size a resize gives a video. H.264 and HEVC take even sides only: the
 * side asked for is held even and never above the video's own, the other
 * kept to shape, to the nearest even (ffmpeg's `-2`). The name and the
 * encoder both read it, so `-200x112` is what the file is.
 */
export function videoResized(from: Size, spec: ResizeSpec): Size {
  const down = (n: number) => Math.max(2, Math.floor(n / 2) * 2)
  const near = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  if ('height' in spec) {
    const height = down(Math.min(down(spec.height), from.height))
    return { width: near((height * from.width) / from.height), height }
  }
  const width =
    'width' in spec
      ? down(Math.min(down(spec.width), from.width))
      : down((from.width * spec.percent) / 100)
  return { width, height: near((width * from.height) / from.width) }
}

/** Boost's limits (16,384 px a side, 100 MP), applied to a size rather than a scale. */
export function sizeOverLimit(size: Size): { side: number } | { megapixels: number } | undefined {
  return boostOverLimit(size.width, size.height, 1)
}
