/**
 * Safari's sign-in, which yt-dlp reads from a file macOS keeps behind Full
 * Disk Access (video links spec §5.2): the terminal app that needs it, by
 * the name System Settings lists it under, and the settings pane to open.
 */
import { spawn } from 'node:child_process'

const NAMES: Record<string, string> = {
  Apple_Terminal: 'Terminal',
  'iTerm.app': 'iTerm',
  ghostty: 'Ghostty',
  WezTerm: 'WezTerm',
  WarpTerminal: 'Warp',
  vscode: 'Visual Studio Code',
  Hyper: 'Hyper',
  kitty: 'kitty',
  alacritty: 'Alacritty',
  tabby: 'Tabby',
}

/** The terminal app Forge runs in, as Settings names it; undefined when it cannot tell. */
export function terminalName(env: Record<string, string | undefined> = process.env) {
  const program = env.TERM_PROGRAM ?? (env.KITTY_WINDOW_ID ? 'kitty' : undefined)
  return program ? (NAMES[program] ?? program) : undefined
}

/** Opens System Settings at Privacy & Security → Full Disk Access. */
export function openFullDiskAccess(): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn(
      'open',
      ['x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'],
      { stdio: 'ignore', detached: true },
    )
    child.on('error', () => resolve())
    child.on('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
