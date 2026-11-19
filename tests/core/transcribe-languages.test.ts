import { describe, expect, it } from 'vitest'
import { speechLanguages } from '../../src/core/transcribe/languages.js'

describe('speechLanguages (the app’s spoken-language pill)', () => {
  it('names a language alone, and with its region where the list has several', () => {
    const list = speechLanguages(['ja_JP', 'en_US', 'en_GB', 'zh_HK', 'zh_CN', 'fr_FR'])
    expect(list.map((l) => l.label)).toEqual([
      'Chinese (China)',
      'Chinese (Hong Kong)',
      'English (UK)',
      'English (US)',
      'French',
      'Japanese',
    ])
    expect(list.find((l) => l.label === 'English (UK)')?.id).toBe('en_GB')
  })

  it('keeps an id it cannot name as it is, and drops repeats', () => {
    expect(speechLanguages(['xx_YY', 'en_US', 'en_US']).map((l) => l.id)).toEqual([
      'en_US',
      'xx_YY',
    ])
  })
})
