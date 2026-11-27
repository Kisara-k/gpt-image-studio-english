import type { AppSettings } from '../types'
import type { PromptTemplate } from './promptTemplates'
import englishBodies from './promptTemplateEnglishBodies.json'

export interface PromptTemplateField {
  id: string
  label: string
  defaultValue: string
}

interface PromptTemplateVariant {
  body: string
  fields?: PromptTemplateField[]
}

export const ENGLISH_PROMPT_BODIES: Partial<Record<string, PromptTemplateVariant>> = englishBodies

export function resolvePromptTemplate(
  template: Pick<PromptTemplate, 'id' | 'prompt'>,
  language: AppSettings['promptLibraryLanguage'],
  values: Readonly<Record<string, string>> = {},
) {
  const variant = language === 'en' ? ENGLISH_PROMPT_BODIES[template.id] : undefined
  if (!variant) return { text: template.prompt, isEnglish: false, fields: [] }

  const fields = variant.fields ?? []
  const fieldValues = new Map(fields.map(({ id, defaultValue }) => [
    id,
    values[id]?.replace(/[\r\n]+/g, ' ').trim() || defaultValue,
  ]))
  const text = fields.length
    ? variant.body.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (token, id: string) => fieldValues.get(id) ?? token)
    : variant.body
  return { text, isEnglish: true, fields }
}
