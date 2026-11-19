export interface SearchRequest {
  /** Encodes at a quality and resolves the resulting byte length. */
  encode: (quality: number) => Promise<number>
  targetBytes: number
  min?: number
  max?: number
  /** Called once per encode with a real position in a known sequence. */
  onAttempt?: (attempt: number, of: number) => void
  /**
   * Stops the search between encodes. A search is a chain of awaited encodes
   * with nothing to interrupt it otherwise, so "cancel" can only mean "do not
   * start the next one" — the in-flight encode always finishes.
   */
  signal?: AbortSignal
}

export interface SearchResult {
  quality: number
  bytes: number
  /** True when even the lowest quality overshot the target. */
  missed: boolean
  /**
   * True when `signal` aborted before the search settled. `quality` and
   * `bytes` are then the last measured pair, not an answer — callers must not
   * encode with them.
   */
  cancelled?: boolean
}

const DEFAULT_MIN = 1
const DEFAULT_MAX = 100

/**
 * How many encodes the search can possibly need.
 *
 * Known before the search starts, which is what lets progress be reported
 * honestly: `attempt 3 of 8` is a real position in a bounded sequence, not a
 * percentage invented to look like movement. Spec §12 forbids the latter, and
 * a made-up denominator is the same offence.
 *
 * The `+ 2` is the probes at `max` and then `min` that run before the search
 * proper. The design doc put this bound at `ceil(log2(100))` = 7, which
 * counted the bisection steps and forgot the probes; reporting "attempt 9 of
 * 7" would be exactly the dishonesty this number exists to prevent.
 */
export function maxAttempts(min: number = DEFAULT_MIN, max: number = DEFAULT_MAX): number {
  const range = Math.max(1, max - min + 1)
  if (range <= 2) return range
  return 2 + Math.ceil(Math.log2(range))
}

/**
 * The highest quality whose encoded size fits within `targetBytes`.
 *
 * Assumes only that size rises with quality, which holds for every encoder
 * Forge uses. `encode` is a parameter rather than an import so this module
 * stays free of Sharp and can be tested against arithmetic — and so the same
 * search will serve a PDF encoder later without knowing anything about it.
 */
export async function findQuality(req: SearchRequest): Promise<SearchResult> {
  const min = req.min ?? DEFAULT_MIN
  const max = req.max ?? DEFAULT_MAX
  const of = maxAttempts(min, max)
  let attempt = 0

  // Encodes are the whole cost, so each quality is measured at most once.
  const measured = new Map<number, number>()
  const measure = async (quality: number): Promise<number> => {
    const known = measured.get(quality)
    if (known !== undefined) return known
    attempt += 1
    req.onAttempt?.(attempt, of)
    const bytes = await req.encode(quality)
    measured.set(quality, bytes)
    return bytes
  }

  /**
   * Checked before each encode rather than after: the point of cancelling is
   * to not spend the next several seconds encoding, so the test that matters
   * is "may I start this one", not "was that one wasted".
   */
  const cancelled = () => req.signal?.aborted === true

  // The best case first: if the largest size already fits, there is nothing
  // to search for and the user keeps every bit of quality.
  const atMax = await measure(max)
  if (cancelled()) return { quality: max, bytes: atMax, missed: false, cancelled: true }
  if (atMax <= req.targetBytes) return { quality: max, bytes: atMax, missed: false }

  // The worst case next: if even the smallest size is too big, no search can
  // help, so say so after two encodes instead of bisecting all the way down.
  const atMin = await measure(min)
  if (cancelled()) return { quality: min, bytes: atMin, missed: false, cancelled: true }
  if (atMin > req.targetBytes) return { quality: min, bytes: atMin, missed: true }

  // Same bisection as ever over the whole range, so the answer is unchanged;
  // the two probes are reused when it lands on them.
  let low = min
  let high = max
  let best: SearchResult | undefined

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const bytes = await measure(mid)
    if (cancelled()) return { quality: mid, bytes, missed: false, cancelled: true }
    if (bytes <= req.targetBytes) {
      best = { quality: mid, bytes, missed: false }
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  // `min` fits, so the bisection always finds something.
  return best ?? { quality: min, bytes: atMin, missed: false }
}
