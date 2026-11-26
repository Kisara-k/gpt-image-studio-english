import { describe, expect, it } from 'vitest'
import { normalizeSettings } from './apiProfiles'
import { BUILT_IN_PROMPT_TEMPLATES } from './promptTemplates'
import { ENGLISH_PROMPT_BODIES, resolvePromptTemplate } from './promptTemplateVariants'

const poster = BUILT_IN_PROMPT_TEMPLATES.find(({ id }) => id === 'image2hub-vacation-guide')!

describe('Prompt Library language and fields', () => {
  it('uses the original when selected or when an English body is unavailable', () => {
    expect(resolvePromptTemplate(poster, 'original').text).toBe(poster.prompt)
    expect(resolvePromptTemplate({ id: 'missing', prompt: '原始提示词' }, 'en')).toEqual({
      text: '原始提示词',
      isEnglish: false,
      fields: [],
    })
  })

  it('uses defaults for empty fields and includes literal custom values', () => {
    const original = resolvePromptTemplate(poster, 'en')
    expect(original.text).toContain('Escape the Office: A Travel Guide')
    expect(original.fields[0].label).toBe('Poster theme')
    expect(resolvePromptTemplate(poster, 'en', { theme: ' ' }).text).toBe(original.text)
    expect(resolvePromptTemplate(poster, 'en', { theme: '$& {{theme}} 京都' }).text)
      .toContain('Theme: $& {{theme}} 京都.')
  })

  it('keeps catalog IDs and explicitly authored field tokens consistent', () => {
    const ids = new Set(BUILT_IN_PROMPT_TEMPLATES.map(({ id }) => id))
    for (const [id, entry] of Object.entries(ENGLISH_PROMPT_BODIES)) {
      expect(ids.has(id), id).toBe(true)
      expect(entry?.body.trim(), id).toBeTruthy()
      const fields = entry?.fields ?? []
      const declared = fields.map((field) => field.id).sort()
      const tokens = new Set(Array.from(entry?.body.matchAll(/\{\{([a-z][a-z0-9_]*)\}\}/g) ?? [], (match) => match[1]))
      expect(declared, id).toEqual([...tokens].sort())
      for (const field of fields) {
        expect(field.label.trim(), id).toBeTruthy()
        expect(field.defaultValue.trim(), id).toBeTruthy()
      }
    }
  })

  it('loads legacy and invalid settings with the original prompt language', () => {
    expect(normalizeSettings({}).promptLibraryLanguage).toBe('original')
    expect(normalizeSettings({ promptLibraryLanguage: 'invalid' }).promptLibraryLanguage).toBe('original')
    expect(normalizeSettings({ promptLibraryLanguage: 'en' }).promptLibraryLanguage).toBe('en')
  })
})
