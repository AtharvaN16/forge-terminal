/**
 * Ink's output caches, kept from one frame to the next.
 *
 * Ink builds a fresh `Output` for every frame, and with it fresh caches, so
 * each frame tokenises the SGR codes of every line on the screen again, the
 * lines that did not change with the rest. Measured on the idle home
 * (2026-11-19): that tokenising is a third of what the drop surface's ripple
 * costs, and the band, the tabs, the field and the key row (most of the
 * codes) are the same on every frame. scripts/ink-lasting-caches.mjs points
 * Ink's `Output` here in the built bundle; Ink never changes what it reads
 * out of these caches, so sharing them draws the same frames.
 *
 * Each cache keeps two generations: what a frame asks for stays, and what no
 * frame has asked for in a generation goes, so the ripple's ever-new lines
 * cannot grow it.
 */

/** A Map of at most twice `limit` entries that keeps the ones still being read. */
export class GenerationalMap<K, V> {
  private now = new Map<K, V>()
  private before = new Map<K, V>()

  constructor(private readonly limit: number) {}

  get(key: K): V | undefined {
    const hit = this.now.get(key)
    if (hit !== undefined) return hit
    const old = this.before.get(key)
    if (old !== undefined) this.set(key, old)
    return old
  }

  set(key: K, value: V): this {
    this.now.set(key, value)
    if (this.now.size >= this.limit) {
      this.before = this.now
      this.now = new Map()
    }
    return this
  }

  get size(): number {
    return this.now.size + this.before.size
  }
}

/** Lines a frame writes are a few dozen; characters and widths, a few hundred. */
const LINES = 256
const WIDTHS = 2048

interface InkCaches {
  widths: unknown
  blockWidths: unknown
  styledChars: unknown
}

const made = new WeakMap<object, InkCaches>()

/** The one set of `OutputCaches` every frame's `Output` shares. */
export function lastingOutputCaches<T extends InkCaches>(OutputCaches: new () => T): T {
  const had = made.get(OutputCaches)
  if (had) return had as T
  const caches = new OutputCaches()
  caches.widths = new GenerationalMap(WIDTHS)
  caches.blockWidths = new GenerationalMap(LINES)
  caches.styledChars = new GenerationalMap(LINES)
  made.set(OutputCaches, caches)
  return caches
}
