import { render } from 'ink-testing-library'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { MediaInfo } from '../../src/core/types.js'
import { ExactSizeStep } from '../../src/shell/components/ExactSizeStep.js'
import { LengthStep } from '../../src/shell/components/LengthStep.js'
import { MediaFormatPicker } from '../../src/shell/components/MediaFormatPicker.js'
import { PageGrid } from '../../src/shell/components/PageGrid.js'
import { ResizeStep } from '../../src/shell/components/ResizeStep.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK, modePalette } from '../../src/shell/theme.js'

const ESC = String.fromCharCode(27)
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const settle = () => new Promise((r) => setTimeout(r, 60))
const W = 80
const noop = () => {}

/**
 * Home's band and drop zone set the app's margins (2026-10-20): two columns
 * either side stay bare. QA 06 #8 found these screens a column or two out.
 */
async function expectOnMargins(node: ReactElement) {
  const app = render(<ThemeProvider palette={modePalette(DARK, 'edit')}>{node}</ThemeProvider>)
  await settle()
  for (const line of (app.lastFrame() ?? '').split('\n')) {
    const cells = [...line.replace(SGR, '')]
    expect(cells.slice(0, 2).join(''), line).toBe(cells.length ? '  ' : '')
    expect(
      cells
        .slice(W - 2)
        .join('')
        .trim(),
      line,
    ).toBe('')
  }
}

const clip = {
  kind: 'media',
  path: '/clips/a.mp4',
  format: 'mp4',
  bytes: 1000,
  facts: { duration: 20, audio: false, video: { width: 640, height: 360 } },
} as unknown as MediaInfo

describe('screens on the app’s margins (QA 06 #8)', () => {
  it('Trim', async () => {
    await expectOnMargins(
      <LengthStep source={clip} title="Trim" onSubmit={noop} onCancel={noop} width={W} />,
    )
  })

  it('the video format picker', async () => {
    await expectOnMargins(
      <MediaFormatPicker
        mode="convert"
        targets={['mp4', 'hevc', 'webm', 'gif', 'mp3', 'm4a', 'wav']}
        onSubmit={noop}
        onCancel={noop}
        width={W}
      />,
    )
  })

  it('the PDF page grid', async () => {
    await expectOnMargins(
      <PageGrid
        mode="cell"
        pageCount={5}
        selected={[]}
        cuts={[]}
        onSubmit={noop}
        width={W}
        height={24}
      />,
    )
  })

  it('Resize, its line under the slider at 100 % and past it', async () => {
    for (const percent of [100, 50, 150]) {
      await expectOnMargins(
        <ResizeStep
          mode="edit"
          aside="photo.png"
          from={{ width: 1600, height: 1200 }}
          percent={percent}
          max={400}
          onChange={noop}
          onSubmit={noop}
          onExact={noop}
          onCancel={noop}
          width={W}
        />,
      )
    }
  })

  it('Exact size', async () => {
    await expectOnMargins(
      <ExactSizeStep
        mode="edit"
        aside="photo.png"
        from={{ width: 1600, height: 1200 }}
        percent={100}
        onSubmit={noop}
        onCancel={noop}
        width={W}
      />,
    )
  })
})
