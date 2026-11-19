/**
 * The spoken languages transcribe's language pill steps through: the ids
 * Apple's recogniser hears (`en_US`, `zh_HK`), each named in English. A
 * language named once is its name alone ("Japanese"); one the list has in
 * several regions carries the region ("English (UK)", "Chinese (Hong Kong)").
 * Sorted by name, so ←→ walks the alphabet. Pure.
 */
export interface SpeechLanguage {
  /** As the recogniser names it, and as `--locale` takes it. */
  id: string
  label: string
}

// `fallback: 'none'`: an unknown code has no name, rather than itself as one.
const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })
const regionNames = new Intl.DisplayNames(['en'], {
  type: 'region',
  style: 'short',
  fallback: 'none',
})

const nameOf = (f: Intl.DisplayNames, code: string): string | undefined => {
  try {
    return f.of(code) || undefined
  } catch {
    return undefined
  }
}

export function speechLanguages(ids: readonly string[]): SpeechLanguage[] {
  const unique = [...new Set(ids)]
  const parts = unique.map((id) => {
    const [language = '', region] = id.split(/[-_]/)
    return { id, language, region }
  })
  const seen = new Map<string, number>()
  for (const p of parts) seen.set(p.language, (seen.get(p.language) ?? 0) + 1)
  return parts
    .map(({ id, language, region }) => {
      const name = nameOf(languageNames, language)
      if (name === undefined) return { id, label: id }
      const place =
        region && (seen.get(language) ?? 0) > 1 ? nameOf(regionNames, region) : undefined
      return { id, label: place ? `${name} (${place})` : name }
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'en'))
}
