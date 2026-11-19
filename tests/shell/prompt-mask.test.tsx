import { render } from 'ink-testing-library'
import { createElement, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

const copy = vi.fn()
vi.mock('../../src/shell/clipboard.js', () => ({ copy: (t: string) => copy(t), paste: () => '' }))

const { Prompt } = await import('../../src/shell/components/Prompt.js')

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

function Field({ mask }: { mask: boolean }) {
  const [value, setValue] = useState('')
  return createElement(Prompt, {
    value,
    onChange: setValue,
    onSubmit: () => {},
    placeholder: '',
    isActive: true,
    variant: 'inline',
    width: 40,
    mask,
  })
}

// A password field: dots on screen, and nothing it removes goes on the
// clipboard the rest of the machine shares (invariant 8).
describe('a masked prompt', () => {
  it('draws dots, never the text', async () => {
    const { stdin, lastFrame } = render(createElement(Field, { mask: true }))
    stdin.write('hunter2')
    await settle()
    expect(lastFrame()).toContain('•••••••')
    expect(lastFrame()).not.toContain('hunter')
  })

  it('kills without copying', async () => {
    copy.mockClear()
    const { stdin } = render(createElement(Field, { mask: true }))
    stdin.write('hunter2')
    await settle()
    stdin.write('\x15') // ctrl-u
    await settle()
    expect(copy).not.toHaveBeenCalled()
  })

  it('an unmasked prompt still copies what ctrl-u removes', async () => {
    copy.mockClear()
    const { stdin } = render(createElement(Field, { mask: false }))
    stdin.write('abc')
    await settle()
    stdin.write('\x15')
    await settle()
    expect(copy).toHaveBeenCalledWith('abc')
  })
})
