// B9 (2026-11): the key row offers ↵ only while ↵ will act. Exact size with
// an empty or zero side, or a size over the limits, does nothing on ↵.
import { render } from 'ink-testing-library'
import { describe, expect, it, vi } from 'vitest'
import { ExactSizeStep } from '../../src/shell/components/ExactSizeStep.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK, modePalette } from '../../src/shell/theme.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))
const SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const keyRow = (f: string | undefined) =>
  (f ?? '').replace(SGR, '').trimEnd().split('\n').at(-1) ?? ''

function step() {
  const onSubmit = vi.fn()
  const app = render(
    <ThemeProvider palette={modePalette(DARK, 'edit')}>
      <ExactSizeStep
        mode="edit"
        aside="photo.png"
        from={{ width: 400, height: 300 }}
        percent={50}
        onSubmit={onSubmit}
        onCancel={() => {}}
        width={80}
      />
    </ThemeProvider>,
  )
  return { ...app, onSubmit }
}

describe('Exact size’s keys (B9)', () => {
  it('offers ↵ confirm while the size can be confirmed', () => {
    expect(keyRow(step().lastFrame())).toContain('↵  confirm')
  })

  it('drops ↵ confirm while the width is 0, and brings it back with a size', async () => {
    const { stdin, lastFrame, onSubmit } = step()
    stdin.write('0')
    await settle()
    expect(keyRow(lastFrame())).not.toContain('confirm')
    expect(keyRow(lastFrame())).toContain('tab')
    stdin.write('\r')
    await settle()
    expect(onSubmit).not.toHaveBeenCalled()
    stdin.write('\u007f')
    await settle()
    expect(keyRow(lastFrame())).not.toContain('confirm')
    stdin.write('120')
    await settle()
    expect(keyRow(lastFrame())).toContain('↵  confirm')
  })

  it('drops it over the limits too', async () => {
    const { stdin, lastFrame } = step()
    stdin.write('999999')
    await settle()
    expect(keyRow(lastFrame())).not.toContain('confirm')
  })
})
