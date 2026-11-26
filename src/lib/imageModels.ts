import type { ApiProfile } from '../types'

export const DEFAULT_IMAGES_MODEL = 'gpt-image-2.6-sunburst'
/** Images API requires svg.model, the text model that authors the SVG, when generating SVG. */
export const DEFAULT_SVG_MODEL = 'gpt-6.1-sol'

export function getImageModelFamily(profile: Pick<ApiProfile, 'provider' | 'apiMode' | 'model'>): 'gemini' | 'grok' | 'seedream' | null {
  if (profile.provider === 'openai' && profile.apiMode === 'responses') return null
  if (profile.provider === 'google') return 'gemini'
  if (profile.provider === 'xai') return 'grok'
  if (profile.provider === 'bytedance') return 'seedream'
  const model = profile.model.trim().toLowerCase()
  if (/(?:^|\/)(?:doubao-)?seedream[-_/ ]*v?5[._-]5(?:$|[-_/ ])/.test(model)) return 'seedream'
  if (/(?:^|\/)gemini-[^/]*image|(?:^|\/)(?:gemini-)?nano[-_]?banana/.test(model)) return 'gemini'
  if (/(?:^|\/)grok-[^/]*image|(?:^|\/)grok-imagine-\d/.test(model)) return 'grok'
  return null
}

export function supportsGrokQuality(model: string) {
  return /grok-imagine-image(?:-|\/v)2[.-]0(?:$|[-/])/.test(model.toLowerCase())
}

export function usesGrokSizeParams(profile: ApiProfile) {
  return profile.provider === 'openai' && /(?:^|\/)grok-imagine-1\.5-(?:apimart|ext)$/i.test(profile.model)
}

export function getImageGenerationModel(profile: ApiProfile) {
  return profile.provider === 'openai' && profile.apiMode === 'responses'
    ? profile.imageGenerationModel?.trim() ?? ''
    : profile.model
}

/** Use the official default image model for capability checks when Responses omits it. Leave the request's model field unset. */
export function getEffectiveImageGenerationModel(profile: ApiProfile) {
  return getImageGenerationModel(profile) || (profile.provider === 'openai' && profile.apiMode === 'responses' ? DEFAULT_IMAGES_MODEL : '')
}

/** Parse major and minor versions from IDs such as gpt-image-2.6-flare and openai/gpt-image-2.5/sunburst. Return null for unknown forms. */
function parseGptImageVersion(model: string) {
  const match = model.trim().toLowerCase().match(/gpt-image-(\d+)(?:\.(\d+))?/)
  return match ? { major: Number(match[1]), minor: Number(match[2] ?? 0) } : null
}

function isGptImageModelAtLeast(model: string, major: number, minor: number) {
  const version = parseGptImageVersion(model)
  if (!version) return false
  return version.major > major || (version.major === major && version.minor >= minor)
}

/** xhigh and max quality and separate markup editing. */
export function isGptImage25PlusModel(model: string) {
  return isGptImageModelAtLeast(model, 2, 5)
}

/** Complexity and SVG or GIF output. GPT Image 2.5 rejects these parameters. */
export function isGptImage26PlusModel(model: string) {
  return isGptImageModelAtLeast(model, 2, 6)
}

/** xhigh and max quality. fal.ai limits its GPT Image 2.6 endpoints to high. */
export function supportsExtendedQuality(profile: ApiProfile) {
  const model = getEffectiveImageGenerationModel(profile)
  if (profile.provider === 'fal' && isGptImage26PlusModel(model)) return false
  return isGptImage25PlusModel(model)
}

/** Model-level complexity, SVG, and GIF support. paramCompatibility applies endpoint-specific restrictions. */
export function supportsGptImage26Params(profile: ApiProfile) {
  return isGptImage26PlusModel(getEffectiveImageGenerationModel(profile))
}

/** OpenAI supports markup in Images API edits only. fal.ai supports it on GPT Image 2.6 endpoints. */
export function supportsImageMarkup(profile: ApiProfile) {
  if (profile.provider === 'fal') return isGptImage26PlusModel(profile.model)
  return profile.provider === 'openai' && profile.apiMode === 'images' && !profile.codexCli && isGptImage25PlusModel(profile.model)
}

export function isVectorOrAnimatedFormat(format: string | undefined) {
  return format === 'svg' || format === 'gif'
}
