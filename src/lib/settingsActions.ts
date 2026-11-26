import { DEFAULT_STREAM_PARTIAL_IMAGES, type ApiProfile, type AppSettings, type CustomProviderDefinition } from '../types'
import { normalizeBaseUrl } from './api'
import {
  DEFAULT_FAL_BASE_URL,
  NATIVE_IMAGE_PROVIDERS,
  DEFAULT_FAL_MODEL_LIST,
  DEFAULT_IMAGES_MODEL,
  DEFAULT_RESPONSES_MODEL,
  DEFAULT_SETTINGS,
  createDefaultOpenAIProfile,
  getCustomProviderDefinition,
  getDefaultApiProfileId,
  isOpenAICompatibleProvider,
  normalizeCustomProviderDefinition,
  normalizeSettings,
  normalizeStreamPartialImages,
  switchApiProfileProvider,
} from './apiProfiles'
import { isApiProxyAvailable, isApiProxyLocked, readClientDevProxyConfig } from './devProxy'
import { isTauri } from './platform'
import {
  getDefaultPresetBaseUrl,
  getDefaultPresetProfileId,
  getPresetProfileIds,
  isPresetConfigDeletionPrevented,
  isPresetConfigOnlyEnabled,
  isPresetProviderDeletionPrevented,
} from './presetConfig'

// Settings and the CLI share these edits. The store's setSettings persists the result.

export function newId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function isAsyncCustomProvider(provider: CustomProviderDefinition | null | undefined) {
  return Boolean(provider?.poll || provider?.submit.taskIdPath || provider?.editSubmit?.taskIdPath || provider?.modelOverrides?.some((item) => item.poll || item.submit.taskIdPath || item.editSubmit?.taskIdPath))
}

export function isProfileApiProxyEligible(settings: AppSettings, profile: ApiProfile) {
  if (!isOpenAICompatibleProvider(settings, profile.provider)) return false
  const customProvider = getCustomProviderDefinition(settings, profile.provider)
  return !isAsyncCustomProvider(customProvider)
}

export function getDefaultModelForMode(apiMode: AppSettings['apiMode']) {
  return apiMode === 'responses' ? DEFAULT_RESPONSES_MODEL : DEFAULT_IMAGES_MODEL
}

/** Fill in missing API profile names, URLs, models, and timeouts. Remove options that do not apply to the provider. */
export function prepareSettingsForCommit(draft: AppSettings): AppSettings {
  const proxyConfig = readClientDevProxyConfig()
  const apiProxyAvailable = isApiProxyAvailable(proxyConfig)
  const apiProxyLocked = isApiProxyLocked(proxyConfig)
  const defaultProfileId = getDefaultPresetProfileId() ?? getDefaultApiProfileId(draft)
  const profiles = draft.profiles.map((profile) => {
    const nativeProvider = profile.provider === 'google' || profile.provider === 'xai' || profile.provider === 'bytedance' ? NATIVE_IMAGE_PROVIDERS[profile.provider] : null
    const nextApiProxy = isProfileApiProxyEligible(draft, profile) && apiProxyAvailable ? (apiProxyLocked || profile.apiProxy) : false
    const shouldKeepEmptyBaseUrl = profile.provider !== 'fal' && nextApiProxy && !profile.baseUrl.trim()
    const emptyBaseUrlFallback = profile.id === defaultProfileId
      ? getDefaultPresetBaseUrl()
      : DEFAULT_SETTINGS.baseUrl
    const baseUrl = profile.provider === 'fal'
      ? profile.baseUrl.trim().replace(/\/+$/, '') || (profile.id === defaultProfileId ? '' : DEFAULT_FAL_BASE_URL)
      : shouldKeepEmptyBaseUrl ? '' : normalizeBaseUrl(profile.baseUrl.trim() || nativeProvider?.baseUrl || emptyBaseUrlFallback, profile.provider === 'google' ? 'v1beta' : profile.provider === 'bytedance' ? 'v3' : 'v1')
    const defaultModel = nativeProvider?.model ?? (profile.provider === 'fal' ? DEFAULT_FAL_MODEL_LIST : getDefaultModelForMode(profile.apiMode))
    return {
      ...profile,
      name: profile.name.trim() || (profile.id === defaultProfileId ? 'Default' : 'New profile'),
      baseUrl,
      model: profile.model.trim() || defaultModel,
      timeout: Number(profile.timeout) || DEFAULT_SETTINGS.timeout,
      apiProxy: isTauri ? profile.apiProxy : nextApiProxy,
      codexCli: isOpenAICompatibleProvider(draft, profile.provider) ? profile.codexCli : false,
      streamImages: profile.provider === 'openai' ? profile.streamImages : false,
      streamPartialImages: profile.provider === 'openai' ? normalizeStreamPartialImages(profile.streamPartialImages) : DEFAULT_STREAM_PARTIAL_IMAGES,
    }
  })
  const fallbackProfile = createDefaultOpenAIProfile({ id: newId('openai') })
  return normalizeSettings({
    ...draft,
    profiles: profiles.length ? profiles : [fallbackProfile],
    activeProfileId: profiles.some((profile) => profile.id === draft.activeProfileId)
      ? draft.activeProfileId
      : (profiles[0]?.id ?? fallbackProfile.id),
  })
}

/** Return the reason this API profile cannot be deleted, or null if deletion is allowed. */
export function getApiProfileDeleteBlock(settings: AppSettings, id: string) {
  const preset = getPresetProfileIds().has(id)
  const defaultProfileId = getDefaultPresetProfileId() ?? getDefaultApiProfileId(settings)
  if (!settings.profiles.some((item) => item.id === id)) return 'API profile not found'
  if (isPresetConfigOnlyEnabled()) return 'This app only allows preset API profiles. Profiles cannot be deleted'
  if (settings.profiles.length <= 1) return 'Keep at least one API profile'
  if (preset && isPresetConfigDeletionPrevented()) return 'Preset API profiles cannot be deleted'
  if (!preset && id === defaultProfileId) return 'The default API profile cannot be deleted'
  return null
}

/** Call getApiProfileDeleteBlock before deleting a profile. If it was active, activate the first remaining profile. */
export function removeApiProfile(settings: AppSettings, id: string) {
  const profiles = settings.profiles.filter((item) => item.id !== id)
  return normalizeSettings({
    ...settings,
    profiles,
    activeProfileId: settings.activeProfileId === id ? profiles[0].id : settings.activeProfileId,
  })
}

/** Return the reason this custom provider cannot be deleted, or null if deletion is allowed. */
export function getCustomProviderDeleteBlock(settings: AppSettings, id: string) {
  if (!settings.customProviders.some((item) => item.id === id)) return 'Custom provider not found'
  if (isPresetConfigOnlyEnabled() || isPresetProviderDeletionPrevented(id, settings.profiles)) return 'Preset providers cannot be deleted'
  return null
}

/** When deleting a custom provider, switch its profiles to the OpenAI-compatible API. */
export function removeCustomProvider(settings: AppSettings, id: string) {
  return normalizeSettings({
    ...settings,
    customProviders: settings.customProviders.filter((provider) => provider.id !== id),
    profiles: settings.profiles.map((profile) =>
      profile.provider === id ? switchApiProfileProvider(profile, 'openai') : profile,
    ),
  })
}

/** Parse custom provider JSON or throw on invalid input. Replace editingId when editing and allocate a unique ID when adding. */
export function buildCustomProvider(input: unknown, existing: CustomProviderDefinition[], editingId: string | null) {
  const usedIds = new Set(existing.filter((item) => item.id !== editingId).map((item) => item.id))
  const provider = normalizeCustomProviderDefinition(
    editingId && input && typeof input === 'object' ? { ...input, id: editingId } : input,
    usedIds,
  )
  if (!provider) throw new Error('Invalid custom provider configuration')
  return provider
}
