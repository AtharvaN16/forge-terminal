import { writeSync } from 'node:fs'
import { useStdin, useStdout } from 'ink'
import { useEffect, useRef } from 'react'
import { reraise } from './useMouse.js'

/**
 * Focus reporting (DECSET 1004): the terminal says `ESC [ I` when its window
 * comes to the front and `ESC [ O` when it goes. Home uses the first to look
 * at the clipboard again, so a picture copied in another app is offered the
 * moment you come back, and both to hold its ripple still while the window
 * is behind another (`useAwake`). Terminal.app, iTerm2, Ghostty and kitty all
 * send it; a terminal that doesn't simply never reports, and the idle timer
 * alone decides.
 *
 * Both reports reach `useInput` as `[I` / `[O` too; `isStrayEscapeSequence`
 * keeps them out of every field.
 */
export const FOCUS_ON = '\x1b[?1004h'
export const FOCUS_OFF = '\x1b[?1004l'

export function isFocusIn(data: string): boolean {
  return data === '\x1b[I'
}

export function isFocusOut(data: string): boolean {
  return data === '\x1b[O'
}

/**
 * Reporting is one mode on the terminal, and more than one hook wants it, so
 * it is counted: on with the first, off with the last. Off again however the
 * process ends.
 */
let reporters = 0
let exitHooked = false
function writeNow(out: NodeJS.WriteStream, text: string): void {
  // As useMouse: writeSync, since on exit a buffered write can be lost.
  const fd = (out as { fd?: number }).fd
  try {
    if (typeof fd === 'number') writeSync(fd, text)
    else out.write(text)
  } catch {
    out.write(text)
  }
}
export function holdReporting(out: NodeJS.WriteStream | undefined): () => void {
  if (out?.isTTY !== true) return () => {}
  if (reporters === 0) out.write(FOCUS_ON)
  reporters += 1
  const off = () => {
    if (reporters === 0) return
    reporters = 0
    writeNow(out, FOCUS_OFF)
  }
  // As useMouse and useTerminalBackground: off, then the signal again.
  const onSignal = (signal: NodeJS.Signals) => {
    off()
    process.removeListener(signal, onSignal)
    reraise(signal)
  }
  if (!exitHooked) {
    exitHooked = true
    process.on('exit', off)
  }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  process.on('SIGHUP', onSignal)
  let released = false
  return () => {
    if (released) return
    released = true
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    process.removeListener('SIGHUP', onSignal)
    if (reporters === 0) return
    reporters -= 1
    if (reporters === 0) writeNow(out, FOCUS_OFF)
  }
}

type InputEmitter = {
  on: (event: string, listener: (data: string) => void) => void
  removeListener: (event: string, listener: (data: string) => void) => void
}

/**
 * Calls `onChange(true)` when the window comes to the front and
 * `onChange(false)` when it goes, while mounted and `enabled`. Only asks the
 * terminal to report on a real terminal, never into piped output; listens
 * either way, so a test can send the reports.
 */
export function useFocusChange(onChange: (focused: boolean) => void, enabled = true): void {
  const { internal_eventEmitter } = useStdin() as ReturnType<typeof useStdin> & {
    internal_eventEmitter?: InputEmitter
  }
  const { stdout } = useStdout()
  const handler = useRef(onChange)
  handler.current = onChange

  useEffect(() => {
    if (!enabled) return
    const onInput = (data: string) => {
      if (isFocusIn(data)) handler.current(true)
      else if (isFocusOut(data)) handler.current(false)
    }
    internal_eventEmitter?.on('input', onInput)
    const release = holdReporting(stdout as NodeJS.WriteStream | undefined)
    return () => {
      internal_eventEmitter?.removeListener('input', onInput)
      release()
    }
  }, [enabled, internal_eventEmitter, stdout])
}

/** Calls `onFocusIn` each time the window comes back to the front (see `useFocusChange`). */
export function useFocusIn(onFocusIn: () => void, enabled = true): void {
  const handler = useRef(onFocusIn)
  handler.current = onFocusIn
  useFocusChange((focused) => {
    if (focused) handler.current()
  }, enabled)
}
