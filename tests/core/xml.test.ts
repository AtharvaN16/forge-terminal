import { describe, expect, it } from 'vitest'
import { escapeHtml } from '../../src/core/transcribe/output.js'
import { xmlLegal } from '../../src/core/xml.js'

describe('xmlLegal', () => {
  it('drops the C0 controls XML cannot hold, and keeps tab, line feed and carriage return', () => {
    expect(xmlLegal('a\u0000b\u0001c\u0008d\u000Be\u000Cf\u001Fg')).toBe('abcdefg')
    expect(xmlLegal('a\tb\nc\rd')).toBe('a\tb\nc\rd')
  })

  it('drops U+FFFE, U+FFFF and half a surrogate pair, and keeps a whole one', () => {
    expect(xmlLegal('a￾b￿c')).toBe('abc')
    expect(xmlLegal('a\uD800b\uDC00c')).toBe('abc')
    expect(xmlLegal('sun 🌅')).toBe('sun 🌅')
  })

  it('leaves ordinary text of any script alone', () => {
    const text = 'zażółć Καλημέρα привет 中文 مرحبا שלום नमस्ते → £'
    expect(xmlLegal(text)).toBe(text)
  })
})

describe('escapeHtml', () => {
  it('escapes markup and drops control characters', () => {
    expect(escapeHtml('<b>&\u0001"')).toBe('&lt;b&gt;&amp;&quot;')
  })
})
