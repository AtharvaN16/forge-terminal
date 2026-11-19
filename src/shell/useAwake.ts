import { useStdin, useStdout } from 'ink'
import { useEffect, useRef, useState } from 'react'

/**
 * How long with no input before ambient motion holds still (owner, 2026-11-19).
 * A terminal app left open should cost next to nothing: the drop surface's
 * ripple was nearly all of the idle home's CPU.
 */
export const IDLE_FREEZE_MS = 30_000

/**
 * False once `idleMs` pass with nothing from the person: no key, mouse
 * report, paste or drop (all of which reach Ink's input channel), and no
 * resize. True again at the next of them. Always true while not `active`.
 * Redraws only when it turns, not on every key; nothing ticks while asleep.
 */
export function useAwake(active: boolean, idleMs = IDLE_FREEZE_MS): boolean {
  const [awake, setAwake] = useState(true)
  const { internal_eventEmitter: input } = useStdin() as ReturnType<typeof useStdin> & {
    internal_eventEmitter?: {
      on: (event: string, listener: () => void) => void
      removeListener: (event: string, listener: () => void) => void
    }
  }
  const { stdout } = useStdout()
  const last = useRef(Date.now())

  useEffect(() => {
    if (!active) return
    last.current = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const sleepLater = () => {
      timer = setTimeout(
        () => {
          timer = undefined
          if (Date.now() - last.current >= idleMs) setAwake(false)
          else sleepLater()
        },
        Math.max(0, last.current + idleMs - Date.now()),
      )
    }
    const onInput = () => {
      last.current = Date.now()
      setAwake(true)
      if (timer === undefined) sleepLater()
    }
    sleepLater()
    input?.on('input', onInput)
    stdout?.on('resize', onInput)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      input?.removeListener('input', onInput)
      stdout?.off('resize', onInput)
    }
  }, [active, idleMs, input, stdout])

  return awake || !active
}
