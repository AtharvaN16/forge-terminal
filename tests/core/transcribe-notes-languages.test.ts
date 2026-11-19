import { describe, expect, it } from 'vitest'
import { notesSpeak } from '../../src/core/transcribe/notes-languages.js'

describe('notesSpeak (QA 05 #4, #5)', () => {
  it('writes notes for English in any region and either spelling of the locale', () => {
    for (const id of ['en_US', 'en-GB', 'en', 'EN_au']) expect(notesSpeak(id)).toBe(true)
  })

  it('writes none for a language not checked yet, or no language at all', () => {
    for (const id of ['fr_FR', 'hi-IN', 'zh_CN', 'yue_CN', '', null, undefined])
      expect(notesSpeak(id)).toBe(false)
  })
})
