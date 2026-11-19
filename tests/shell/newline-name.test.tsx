import { render } from 'ink-testing-library'
import { describe, expect, it } from 'vitest'
import type { ImageInfo } from '../../src/core/types.js'
import { FileCard } from '../../src/shell/components/FileCard.js'
import { ThemeProvider } from '../../src/shell/ThemeContext.js'
import { DARK } from '../../src/shell/theme.js'

describe('a file name with a line break in it (QA 08 #11)', () => {
  it('keeps the card whole: the break is shown as ?, as every other name shows one', () => {
    const source = {
      kind: 'image',
      path: '/tmp/line1\nline2.jpg',
      format: 'jpeg',
      width: 1600,
      height: 1200,
      bytes: 400_000,
      hasAlpha: false,
    } as ImageInfo
    const frame =
      render(
        <ThemeProvider palette={DARK}>
          <FileCard source={source} width={60} />
        </ThemeProvider>,
      ).lastFrame() ?? ''
    expect(frame).toContain('line1?line2.jpg')
    for (const line of frame.split('\n').filter((l) => l.includes('line'))) {
      expect(line.trimEnd()).toMatch(/│$/)
    }
  })
})
