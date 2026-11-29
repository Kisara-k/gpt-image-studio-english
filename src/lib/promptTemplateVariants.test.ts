import { describe, expect, it, vi } from 'vitest'
import { normalizeSettings } from './apiProfiles'
import { BUILT_IN_PROMPT_TEMPLATES } from './promptTemplates'
import { resolvePromptTemplate, type ENGLISH_PROMPT_BODIES } from './promptTemplateVariants'

vi.mock('./promptTemplateEnglishBodies.json', () => ({
  default: {
    'test-poster': {
      body: '# Poster\n- Put {{subject}} in the center.\n\n- Caption: 「特売」\n- Frame {{subject}} in {{color}}. Use 4:5.',
      fields: [
        { id: 'subject', label: 'Subject', defaultValue: 'an oak tree' },
        { id: 'color', label: 'Frame color', defaultValue: 'gold' },
      ],
    },
    'test-no-fields': { body: 'Keep 「特売」 in the caption.' },
  },
}))

const poster = { id: 'test-poster', prompt: '# ポスター\n- 中央に樫の木を配置。\n\n- キャプション：「特売」\n- 樫の木を金色の枠で囲む。4:5。' }

function lineLayout(text: string) {
  return text.split('\n').map((line) => Boolean(line.trim()))
}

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
    expect(original.text).toBe('# Poster\n- Put an oak tree in the center.\n\n- Caption: 「特売」\n- Frame an oak tree in gold. Use 4:5.')
    expect(original.fields[0].label).toBe('Subject')
    expect(resolvePromptTemplate(poster, 'en', { subject: ' ' }).text).toBe(original.text)
    expect(resolvePromptTemplate(poster, 'en', { subject: '$& {{subject}} 京都' }).text)
      .toContain('- Put $& {{subject}} 京都 in the center.')
  })

  it('replaces each field at its source position and keeps the line layout', () => {
    const rendered = resolvePromptTemplate(poster, 'en', { subject: 'a\r\nred kite', color: 'green' })
    expect(rendered.text.split('\n')).toEqual([
      '# Poster', '- Put a red kite in the center.', '', '- Caption: 「特売」', '- Frame a red kite in green. Use 4:5.',
    ])
    expect(lineLayout(rendered.text)).toEqual(lineLayout(poster.prompt))
  })

  it('renders English bodies with no editable fields', () => {
    expect(resolvePromptTemplate({ id: 'test-no-fields', prompt: '「特売」' }, 'en')).toEqual({
      text: 'Keep 「特売」 in the caption.',
      isEnglish: true,
      fields: [],
    })
  })

  it('checks source layout and authored field tokens for every published English body', async () => {
    const { default: catalog } = await vi.importActual<{ default: typeof ENGLISH_PROMPT_BODIES }>('./promptTemplateEnglishBodies.json')
    const sources = new Map(BUILT_IN_PROMPT_TEMPLATES.map(({ id, prompt }) => [id, prompt]))
    for (const [id, entry] of Object.entries(catalog)) {
      expect(sources.has(id), id).toBe(true)
      expect(entry?.body.trim(), id).toBeTruthy()
      if (!entry) continue
      expect(lineLayout(entry.body), id).toEqual(lineLayout(sources.get(id)!))
      const fields = entry.fields ?? []
      expect(fields.map((field) => field.id), id).not.toContain('resolution')
      const declared = fields.map((field) => field.id).sort()
      const tokens = new Set(Array.from(entry.body.matchAll(/\{\{([a-z][a-z0-9_]*)\}\}/g), (match) => match[1]))
      expect(declared, id).toEqual([...tokens].sort())
      for (const field of fields) {
        expect(field.label.trim(), id).toBeTruthy()
        expect(field.defaultValue.trim(), id).toBeTruthy()
        expect(field.defaultValue, id).not.toMatch(/[\r\n]/)
      }
    }
  })

  it('offers useful ad copy and specifications for the wireless earbud poster', async () => {
    const { default: catalog } = await vi.importActual<{ default: typeof ENGLISH_PROMPT_BODIES }>('./promptTemplateEnglishBodies.json')
    const entry = catalog['gallery-evo-ad-creative_case189']!
    expect(entry.fields?.map((field) => field.id)).toEqual(['aspect_ratio', 'brand_name', 'product_name', 'ad_copy', 'specifications'])
    expect(entry.body).toContain('copy “{{ad_copy}}”')
    expect(entry.body).toContain('specifications “{{specifications}}”')
    expect(entry.body).toContain('hyper-realistic 8K commercial photography')
  })

  it('uses customizable recipe and portrait details in their main descriptions', async () => {
    const { default: catalog } = await vi.importActual<{ default: typeof ENGLISH_PROMPT_BODIES }>('./promptTemplateEnglishBodies.json')
    expect(catalog['kkkm-gemini-365']!.body.split('\n')[0]).toContain('{{dish_name}}')
    const portrait = catalog['kkkm-gemini-453']!.body.split('\n').find((line) => line.includes('"full_text"'))!
    for (const id of ['build', 'outfit', 'footwear', 'umbrella']) {
      expect(portrait).toContain(`{{${id}}}`)
    }
  })

  it('defaults to English and preserves saved prompt language choices', () => {
    expect(normalizeSettings({}).promptLibraryLanguage).toBe('en')
    expect(normalizeSettings({ promptLibraryLanguage: 'invalid' }).promptLibraryLanguage).toBe('en')
    expect(normalizeSettings({ promptLibraryLanguage: 'en' }).promptLibraryLanguage).toBe('en')
    expect(normalizeSettings({ promptLibraryLanguage: 'original' }).promptLibraryLanguage).toBe('original')
  })
})
