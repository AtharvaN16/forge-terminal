import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import type { MediaInfo } from '../../src/core/types.js'
import { LengthStep } from '../../src/shell/components/LengthStep.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK, modePalette } from '../../src/shell/theme.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

const source = {
  kind: 'media',
  path: '/clips/a.mp4',
  format: 'mp4',
  bytes: 1000,
  facts: { duration: 60, audio: false },
} as unknown as MediaInfo

describe('Trim: a time that arrives in one piece', () => {
  it('takes a pasted time as typed, not only one key at a time', async () => {
    const onSubmit = vi.fn()
    const app = render(
      <ThemeProvider palette={modePalette(DARK, 'edit')}>
        <LengthStep
          source={source}
          title="Trim"
          onSubmit={onSubmit}
          onCancel={() => {}}
          width={80}
        />
      </ThemeProvider>,
    )
    await settle()
    app.stdin.write('0:41')
    await settle()
    app.stdin.write('\r') // places the start
    await settle()
    app.stdin.write('\r') // confirms
    await settle()
    expect(onSubmit).toHaveBeenCalledWith({ start: 41, end: 60 })
  })
})
