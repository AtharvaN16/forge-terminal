import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * macOS's own `avconvert`, for the one thing ffmpeg 7.1 cannot do: HEVC with
 * an alpha channel that Apple's players open. ffmpeg's `hevc_videotoolbox`
 * takes `-alpha_quality`, but QuickTime and AVFoundation refuse what it
 * writes (-12713, measured on 7.1.1, Forge's own build and Homebrew's).
 * Apple's export writes the same codec, and every Apple player shows the
 * transparency.
 *
 * Its preset sets the quality: there is no dial to pass. Sound comes out AAC.
 */
const AVCONVERT = '/usr/bin/avconvert'
const PRESET = 'PresetHEVCHighestQualityWithAlpha'

export const hasAvconvert = (platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'darwin' && existsSync(AVCONVERT)

/** `avconvert progress:  42.10% complete`: the share it reports done, 0–1. */
export function progressOf(chunk: string): number | undefined {
  const all = [...chunk.matchAll(/progress:\s+([\d.]+)%/g)]
  const last = all.at(-1)?.[1]
  if (last === undefined) return undefined
  const share = Number(last) / 100
  return Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : undefined
}

/**
 * Writes `input` to `output` (a `.mov`) as HEVC with alpha. Rejects when
 * avconvert fails or is stopped; the caller removes what it left.
 */
export function hevcWithAlpha(
  input: string,
  output: string,
  opts: { signal?: AbortSignal | undefined; onShare?: (share: number) => void } = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(opts.signal.reason ?? new Error('aborted'))
      return
    }
    const child = spawn(
      AVCONVERT,
      ['--source', input, '--output', output, '--preset', PRESET, '--replace', '--progress'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let said = ''
    const read = (chunk: Buffer) => {
      const text = chunk.toString()
      said = (said + text).slice(-2000)
      const share = progressOf(text)
      if (share !== undefined) opts.onShare?.(share)
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    const stop = () => child.kill('SIGTERM')
    opts.signal?.addEventListener('abort', stop, { once: true })
    child.on('error', (e) => {
      opts.signal?.removeEventListener('abort', stop)
      reject(e)
    })
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', stop)
      if (opts.signal?.aborted) reject(opts.signal.reason ?? new Error('aborted'))
      else if (code === 0) resolve()
      else reject(new Error(`avconvert exited ${code}: ${said.trim().split('\n').at(-1) ?? ''}`))
    })
  })
}
