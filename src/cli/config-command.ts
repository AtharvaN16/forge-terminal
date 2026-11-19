import { stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { configPath, expandTilde, loadPreferences, savePreferences } from '../config/preferences.js'
import { invalidArguments } from '../core/errors.js'
import type { Warning } from '../core/types.js'

export type ConfigKey = 'output' | 'theme' | 'quality' | 'update-check'

export const CONFIG_KEYS: ConfigKey[] = ['output', 'theme', 'quality', 'update-check']

export type ConfigIntent =
  | { kind: 'config'; action: 'list' }
  | { kind: 'config'; action: 'path' }
  | { kind: 'config'; action: 'set'; key: ConfigKey; value: string }

export interface ConfigResult {
  stdout: string[]
  /** Always 0: a rejected value throws `invalid-arguments` instead (spec §3.4). */
  exitCode: 0
  /** The same facts as `stdout`, as data, for --json. */
  config: Record<string, string | number | null>
  warnings: Warning[]
}

/**
 * Returns lines rather than printing them, for the same reason the rest of
 * `cli/` does: the caller owns the streams, so this stays testable without
 * capturing stdout.
 *
 * Exit codes follow spec §3.4: a rejected value is a usage error, thrown as
 * invalid-arguments so it is printed on stderr with exit 2. A rejected value
 * writes nothing, so a typo never half-applies.
 */
export async function runConfig(intent: ConfigIntent): Promise<ConfigResult> {
  if (intent.action === 'path') {
    return { stdout: [configPath()], exitCode: 0, config: { path: configPath() }, warnings: [] }
  }

  if (intent.action === 'list') {
    const { prefs, warning } = await loadPreferences()
    const lines = [
      `output    ${prefs.defaultOutput}`,
      `theme     ${prefs.theme ?? 'not set'}`,
      `quality   ${prefs.quality ?? 'not set'}`,
      `update-check ${prefs.updateCheck === false ? 'off' : 'on'}`,
      '',
      configPath(),
    ]
    // A config that could not be read is reported here rather than swallowed:
    // this is the one command whose whole job is to say what the settings are.
    if (warning !== undefined) lines.unshift(`⚠ ${warning}`, '')
    return {
      stdout: lines,
      exitCode: 0,
      config: {
        output: prefs.defaultOutput,
        theme: prefs.theme ?? null,
        quality: prefs.quality ?? null,
        'update-check': prefs.updateCheck === false ? 'off' : 'on',
        path: configPath(),
      },
      warnings: warning === undefined ? [] : [{ code: 'config-unreadable', message: warning }],
    }
  }

  const { key, value } = intent

  if (key === 'theme') {
    if (value !== 'dark' && value !== 'light') {
      throw invalidArguments(`Theme must be dark or light, not ${value}.`)
    }
    await savePreferences({ theme: value })
    return {
      stdout: [`theme is now ${value}`],
      exitCode: 0,
      config: { theme: value },
      warnings: [],
    }
  }

  if (key === 'quality') {
    const n = Number(value)
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      throw invalidArguments(`Quality must be a whole number between 1 and 100, not ${value}.`)
    }
    await savePreferences({ quality: n })
    return { stdout: [`quality is now ${n}`], exitCode: 0, config: { quality: n }, warnings: [] }
  }

  if (key === 'update-check') {
    if (value !== 'on' && value !== 'off') {
      throw invalidArguments(`update-check must be on or off, not ${value}.`)
    }
    await savePreferences({ updateCheck: value === 'on' })
    return {
      stdout: [`update-check is now ${value}`],
      exitCode: 0,
      config: { 'update-check': value },
      warnings: [],
    }
  }

  if (value.trim().length === 0) {
    throw invalidArguments('Output must be a folder path.')
  }
  // Stored absolute: a relative folder is fixed against where this was typed,
  // or it would mean somewhere else wherever Forge is started next; a leading
  // `~` is home, as the app's typed path reads it.
  const folder = resolve(expandTilde(value))
  // A missing folder is made on the first save. A file anywhere along the
  // path means no folder can be made there.
  let probe = folder
  for (;;) {
    const at = await stat(probe).catch((e: NodeJS.ErrnoException) => e)
    if (!(at instanceof Error)) {
      if (!at.isDirectory()) throw invalidArguments('Output must be a folder path.')
      break
    }
    if (at.code === 'ENOTDIR') throw invalidArguments('Output must be a folder path.')
    const up = dirname(probe)
    if (up === probe) break
    probe = up
  }
  await savePreferences({ defaultOutput: folder })
  return {
    stdout: [`output is now ${folder}`],
    exitCode: 0,
    config: { output: folder },
    warnings: [],
  }
}
