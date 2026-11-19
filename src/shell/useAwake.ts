import { useStdin, useStdout } from 'ink'
import { useEffect, useRef, useState } from 'react'
import { isFocusOut, useFocusChange } from './focus.js'

/**
 * How long with no input before ambient motion holds still (owner, 2026-11-19:
 * 30 s, then 10 s). A terminal app left open should cost next to nothing: the
 * drop surface's ripple was nearly all of the idle home's CPU. 10 s lands in
 * the ripple's hold, so it rests on the full field of dots.
 */
export const IDLE_FREEZE_MS = 10_000

/**
 * False once `idleMs` pass with nothing from the person: no key, mouse
 * report, paste or drop (all of which reach Ink's input channel), and no
 * resize. False at once when the terminal's window goes behind another (focus
 * reporting, where the terminal has it). True again at the next of them, or
 * when the window comes back. Always true while not `active`. Redraws only
 * when it turns, not on every key; nothing ticks while asleep.
 */
export function useAwake(active: boolean, idleMs = IDLE_FREEZE_MS): boolean {
  const [awake, setAwake] = useState(true)
  const { internal_eventEmitter: input } = useStdin() as ReturnType<typeof useStdin> & {
    internal_eventEmitter?: {
      on: (event: string, listener: (data?: string) => void) => void
      removeListener: (event: string, listener: (data?: string) => void) => void
    }
  }
  const { stdout } = useStdout()
  const last = useRef(Date.now())
  const away = useRef<(() => void) | null>(null)
  // Behind another window: hold still now. Back in front: the onInput below
  // has already woken it, since the report arrives as input too.
  useFocusChange((focused) => {
    if (!focused) away.current?.()
  }, active)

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
    const onInput = (data?: string) => {
      // The window going behind another is not the person doing something.
      if (typeof data === 'string' && isFocusOut(data)) return
      last.current = Date.now()
      setAwake(true)
      if (timer === undefined) sleepLater()
    }
    away.current = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      setAwake(false)
    }
    sleepLater()
    input?.on('input', onInput)
    stdout?.on('resize', onInput)
    return () => {
      away.current = null
      if (timer !== undefined) clearTimeout(timer)
      input?.removeListener('input', onInput)
      stdout?.off('resize', onInput)
    }
  }, [active, idleMs, input, stdout])

  return awake || !active
}
