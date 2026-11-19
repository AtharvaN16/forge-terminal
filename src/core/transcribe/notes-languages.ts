/**
 * The spoken languages Apple's model writes notes for (QA 05 #4, #5): only
 * those checked to summarise what was said, numbers included. Hindi notes put
 * the wrong budget in the summary on every run while its transcript was right,
 * so a language joins this list only on evidence. Any other language gets the
 * transcript alone. Pure.
 */
export const NOTES_LANGUAGES: readonly string[] = ['en']

/** Why notes that were asked for are not in the file: an agent's field (MCP). */
export type NotesSkipped =
  /** The spoken language is not one notes are written for. */
  | 'language'
  /** Too little was said to take notes on. */
  | 'too-short'
  /** Apple Intelligence is off. */
  | 'off'
  /** This machine has no Apple Intelligence. */
  | 'unsupported'

/** Whether notes are written for speech in `locale` (`en_US`, `en-GB`, `fr`). */
export function notesSpeak(locale: string | null | undefined): boolean {
  const language = locale?.split(/[-_]/)[0]?.toLowerCase()
  return language !== undefined && NOTES_LANGUAGES.includes(language)
}
