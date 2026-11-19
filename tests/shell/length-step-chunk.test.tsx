import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import type { MediaInfo } from '../../src/core/types.js'
import { LengthStep } from '../../src/shell/components/LengthStep.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK } from '../../src/shell/theme.js'

/** A silent two-minute clip: no peaks are read, so no ffmpeg. */
const source: MediaInfo = {
  kind: 'media',
  path: '/nowhere/clip.mp4',
  format: 'mp4',
  bytes: 1000,
  facts: { duration: 120 },
}
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

describe('Trim: a time and its ↵ typed fast, in one read', () => {
  it('puts the time at the start, as typed one key at a time does', async () => {
    const onSubmit = vi.fn()
    const app = render(
      <ThemeProvider palette={DARK}>
        <LengthStep
          source={source}
          title="Trim"
          onSubmit={onSubmit}
          onCancel={() => {}}
          width={76}
        />
      </ThemeProvider>,
    )
    await settle()
    app.stdin.write('0:41\r')
    await settle()
    expect(onSubmit).not.toHaveBeenCalled()
    app.stdin.write('\r')
    await settle()
    expect(onSubmit).toHaveBeenCalledWith({ start: 41, end: 120 })
  })
})
