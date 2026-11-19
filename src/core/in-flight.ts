import { liveTemps, removeLiveTemps } from './atomic.js'
import { killLiveChildren, liveChildCount } from './children.js'

/**
 * Work this process has under way: jobs an engine is running, the children
 * they started, the temps they are writing. A front end that is about to
 * end Forge — a signal, ctrl-c in the app — asks whether any is left, and
 * abandons what is: children killed, temps removed, so nothing runs on and
 * nothing hidden stays behind.
 */
let jobs = 0

/** Counts `work` as under way until it settles. */
export async function trackJob<T>(work: Promise<T>): Promise<T> {
  jobs++
  try {
    return await work
  } finally {
    jobs--
  }
}

/** Whether anything is still under way. */
export function workInFlight(): boolean {
  return jobs > 0 || liveChildCount() > 0 || liveTemps().length > 0
}

/** Ends what is under way at once. Synchronous: safe in an `exit` handler. */
export function abandonWork(): void {
  killLiveChildren()
  removeLiveTemps()
}
