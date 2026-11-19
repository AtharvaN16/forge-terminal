import { describe, expect, it, vi } from 'vitest'
import { endLeftoverWork, type StopSignal, stopOnSignals } from '../../src/cli/signals.js'

function harness() {
  const listeners = new Map<StopSignal, () => void>()
  const die = vi.fn()
  const opts = {
    die,
    on: (s: StopSignal, l: () => void) => listeners.set(s, l),
    off: (s: StopSignal) => listeners.delete(s),
  }
  const send = (s: StopSignal) => listeners.get(s)?.()
  return { listeners, die, opts, send }
}

describe('stopOnSignals', () => {
  it("calls the run's own stop first, and exits with the signal's status after the grace", () => {
    vi.useFakeTimers()
    const h = harness()
    const stop = vi.fn()
    stopOnSignals(stop, { ...h.opts, graceMs: 1000 })
    h.send('SIGTERM')
    expect(stop).toHaveBeenCalledWith('SIGTERM')
    expect(h.die).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(h.die).toHaveBeenCalledWith('SIGTERM')
    vi.useRealTimers()
  })

  it('ends at once on a second signal', () => {
    const h = harness()
    stopOnSignals(() => {}, { ...h.opts })
    h.send('SIGINT')
    expect(h.die).not.toHaveBeenCalled()
    h.send('SIGINT')
    expect(h.die).toHaveBeenCalledWith('SIGINT')
  })

  it('ends at once on a signal that has no graceful stop', () => {
    const h = harness()
    const stop = vi.fn()
    stopOnSignals(stop, { ...h.opts, graceful: ['SIGINT'] })
    h.send('SIGHUP')
    expect(stop).not.toHaveBeenCalled()
    expect(h.die).toHaveBeenCalledWith('SIGHUP')
  })

  it('lets go of every signal when done', () => {
    const h = harness()
    const done = stopOnSignals(() => {}, { ...h.opts })
    expect(h.listeners.size).toBe(3)
    done()
    expect(h.listeners.size).toBe(0)
  })
})

describe('endLeftoverWork', () => {
  it('returns at once when nothing is under way', async () => {
    const die = vi.fn()
    const abandon = vi.fn()
    await endLeftoverWork({ inFlight: () => false, die, abandon })
    expect(die).not.toHaveBeenCalled()
    expect(abandon).not.toHaveBeenCalled()
  })

  it('lets a run that stops in time end on its own', async () => {
    const die = vi.fn()
    let busy = 3
    await endLeftoverWork({ inFlight: () => busy-- > 0, die, graceMs: 500, pollMs: 1 })
    expect(die).not.toHaveBeenCalled()
  })

  // QA 06-screens #1: a 96 MP AVIF encode held Forge open for 5 minutes after ctrl-c.
  it('abandons work still under way after the grace, and exits', async () => {
    const die = vi.fn()
    const abandon = vi.fn()
    const started = Date.now()
    await endLeftoverWork({ inFlight: () => true, die, abandon, graceMs: 50, pollMs: 5 })
    expect(Date.now() - started).toBeLessThan(500)
    expect(abandon).toHaveBeenCalled()
    expect(die).toHaveBeenCalledWith('SIGINT')
  })
})
