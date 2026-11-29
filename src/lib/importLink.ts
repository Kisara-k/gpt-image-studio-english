import { shouldReturnBase64 } from './apiProfiles'
import { DEFAULT_STREAM_PARTIAL_IMAGES, type ApiProfile, type AppSettings } from '../types'
import { createDefaultOpenAIProfile, getApiProviderLabel, getCustomProviderDefinition, normalizeSettings } from './apiProfiles'
import { normalizeBaseUrl } from './devProxy'
import { getPresetConfig } from './presetConfig'
import { readRuntimeEnv } from './runtimeEnv'
import { buildSettingsFromUrlParams, getExplicitUrlSettingsIds, getUrlSettingsPayload, hasUrlSettingParams } from './urlSettings'

/** One import diff row: before is the old value, after is the new value, and note is explanatory text. */
export interface ImportLinkDiffRow {
  label: string
  before?: ImportLinkDiffValue
  after?: ImportLinkDiffValue
  note?: string
}

/**
 * Unmarked entries are literal profile values such as the URL, model, or name.
 * hint represents a placeholder such as "Key from link". fixed represents a label such as "On" or "Images API".
 */
export interface ImportLinkDiffValue {
  text: string
  hint?: boolean
  fixed?: boolean
}

export interface ImportLinkDiffGroup {
  title: string
  /** Reusing the saved key with a different URL sends the key to that new destination. */
  keyReuse?: boolean
  rows: ImportLinkDiffRow[]
}

/** Remember links prompted this session, including links copied by this app, so returning to the window does not repeat them. */
export const handledImportLinks = new Set<string>()

/** The desktop build reads VITE_WEB_APP_URL from src-tauri/.env. The base is empty when unset. */
export const WEB_APP_URL = readRuntimeEnv(import.meta.env.VITE_WEB_APP_URL).replace(/\/+$/, '')

export const DEEP_LINK_PROTOCOL = 'gpt-image-studio:'

/** Build shared links against the web address instead of tauri.localhost. Use a deep link if no web address is configured. */
export function getProfileImportBaseUrl(client: boolean, href: string, webAppUrl = WEB_APP_URL) {
  if (!client) return href
  return webAppUrl ? `${webAppUrl}/` : `${DEEP_LINK_PROTOCOL}//`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isHttpUrl(value: string | null) {
  if (!value) return false
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Parse query parameters from a supported import link.
 * Deep links need import parameters. Web links need parseable settings or a valid apiUrl to avoid treating ordinary URLs as imports.
 */
export function parseImportLink(text: string): URLSearchParams | null {
  const value = text.trim()
  // Match exactly one standalone link from the clipboard.
  if (!value || value.length > 32768 || /\s/.test(value)) return null

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }

  const params = url.searchParams
  // The app can read upstream clipboard links but registers only its own protocol to avoid taking over another app.
  if (url.protocol === DEEP_LINK_PROTOCOL || url.protocol === 'gpt-image-playground:') return hasUrlSettingParams(params) ? params : null
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null

  const payload = getUrlSettingsPayload(params)
  if (isRecord(payload) && Array.isArray(payload.profiles) && payload.profiles.length > 0) return params
  return isHttpUrl(params.get('apiUrl')) ? params : null
}

/** Compare actual before and after settings for the confirmation preview. Prepare display text here so the UI can render it literally. */
export function describeImportLink(params: URLSearchParams, settings: AppSettings) {
  // Restore a deleted preset in the comparison because importing a link to it restores it first.
  const ids = getExplicitUrlSettingsIds(params)
  const preset = getPresetConfig()
  const restoredProfiles = (preset?.profiles ?? []).filter((profile) =>
    ids.profileIds.includes(profile.id) && !settings.profiles.some((item) => item.id === profile.id))
  const restoredProviders = (preset?.customProviders ?? []).filter((provider) =>
    ids.providerIds.includes(provider.id) && !settings.customProviders.some((item) => item.id === provider.id))
  const current = restoredProfiles.length || restoredProviders.length
    ? normalizeSettings({
        ...settings,
        customProviders: [...settings.customProviders, ...restoredProviders],
        profiles: [...settings.profiles, ...restoredProfiles],
      })
    : settings
  const next = normalizeSettings({ ...current, ...buildSettingsFromUrlParams(current, params) })

  // Collapse whitespace in untrusted display strings to prevent fake rows. Truncate long names but always show the complete hostname.
  const text = (value: string) => value.replace(/\s+/g, ' ').trim()
  const clip = (value: string, max = 80) => {
    const v = text(value)
    return v.length > max ? `${v.slice(0, max)}…` : v
  }
  const empty = { text: '(empty)', hint: true }
  const name = (value: string) => clip(value) || '(empty)'
  const literal = (value: string) => value ? { text: value } : empty
  const formatUrl = (profile: ApiProfile) => {
    try {
      // Parse the URL exactly as buildApiUrl does. Its parser removes embedded tabs and newlines, so collapsing them into spaces beforehand can change the displayed host.
      const url = new URL(normalizeBaseUrl(profile.baseUrl.trim(), profile.provider === 'google' ? 'v1beta' : 'v1'))
      return `${url.protocol}//${url.host}${clip(`${url.pathname}${url.search}`.replace(/^\/$/, ''), 40)}`
    } catch {
      // If parsing fails, show the entire raw address.
      return text(profile.baseUrl)
    }
  }

  // Match field labels to Settings and format and clip the other profile values.
  const fixed = (value: string) => ({ text: value, fixed: true })
  const onOff = (value?: boolean) => fixed(value ? 'On' : 'Off')
  const fields: Array<[string, (profile: ApiProfile) => ImportLinkDiffValue]> = [
    // Display user-supplied provider names as literal values.
    ['Provider Type', (p) => getCustomProviderDefinition(next, p.provider) ? literal(clip(getApiProviderLabel(next, p.provider))) : fixed(getApiProviderLabel(next, p.provider))],
    ['API proxy', (p) => onOff(p.apiProxy)],
    ['API type', (p) => p.apiMode === 'responses' ? fixed('Responses API') : p.apiMode === 'images' ? fixed('Images API') : literal(clip(String(p.apiMode)))],
    ['Selected model', (p) => literal(clip(p.selectedModel ?? ''))],
    ['Reasoning effort', (p) => p.reasoningEffort ? literal(clip(p.reasoningEffort)) : fixed('Default')],
    ['Image model ID', (p) => literal(clip(p.imageGenerationModel ?? ''))],
    ['SVG authoring model ID', (p) => literal(clip(p.svgModel ?? ''))],
    ['SVG reasoning effort', (p) => p.svgReasoningEffort ? literal(clip(p.svgReasoningEffort)) : fixed('Default')],
    ['Streaming', (p) => onOff(p.streamImages)],
    ['Preview images per request', (p) => literal(String(p.streamPartialImages ?? DEFAULT_STREAM_PARTIAL_IMAGES))],
    ['Transparency method', (p) => p.transparentBackgroundMethod === 'local' ? fixed('Local post-processing') : p.transparentBackgroundMethod === 'api' ? fixed('Native API') : literal(clip(String(p.transparentBackgroundMethod)))],
    ['Return Base64 image data', (p) => onOff(shouldReturnBase64(p))],
    ['Codex CLI compatibility mode', (p) => onOff(p.codexCli)],
    ['Request timeout (seconds)', (p) => literal(clip(String(p.timeout)))],
    ['Profile description', (p) => literal(clip(p.description ?? ''))],
  ]
  // Show other field changes with one notice. Other provider drafts can contain URLs and are not displayed individually.
  const shownKeys = new Set(['name', 'baseUrl', 'model', 'apiKey', 'provider', 'apiProxy', 'apiMode', 'selectedModel', 'imageGenerationModel', 'svgModel', 'svgReasoningEffort', 'reasoningEffort', 'streamImages', 'streamPartialImages', 'transparentBackgroundMethod', 'responseFormatB64Json', 'codexCli', 'timeout', 'description'])
  const hidden = (profile: ApiProfile) => JSON.stringify(Object.entries(profile).filter(([key]) => !shownKeys.has(key)))
  // A new profile has additions only. Omit empty fields from its preview.
  const fieldRows = (before: ApiProfile, after: ApiProfile, showBefore: boolean): ImportLinkDiffRow[] => fields
    .filter(([, get]) => JSON.stringify(get(before)) !== JSON.stringify(get(after)) && (showBefore || !get(after).hint))
    .map(([label, get]) => showBefore ? { label, before: get(before), after: get(after) } : { label, after: get(after) })

  const oldById = new Map(current.profiles.map((profile) => [profile.id, profile]))
  const added = next.profiles.filter((profile) => !oldById.has(profile.id))
  const modified = next.profiles.filter((profile) => {
    const old = oldById.get(profile.id)
    return old && JSON.stringify(old) !== JSON.stringify(profile)
  })
  const oldProviderById = new Map(current.customProviders.map((provider) => [provider.id, provider]))
  const providerNames = next.customProviders.filter((provider) => !oldProviderById.has(provider.id)).map((provider) => name(provider.name))
  // A link can replace a provider with the same ID and change the effective endpoint.
  const modifiedProviderNames = next.customProviders.filter((provider) => {
    const old = oldProviderById.get(provider.id)
    return old && JSON.stringify(old) !== JSON.stringify(provider)
  }).map((provider) => name(oldProviderById.get(provider.id)!.name))
  const providerCounts = [
    ...(modifiedProviderNames.length ? [`update ${modifiedProviderNames.length}`] : []),
    ...(providerNames.length ? [`add ${providerNames.length}`] : []),
  ]

  // Prioritize changes to the API URL. Show every entry in the scrolling confirmation body.
  modified.sort((a, b) => Number(b.baseUrl !== oldById.get(b.id)!.baseUrl) - Number(a.baseUrl !== oldById.get(a.id)!.baseUrl))
  const groups: ImportLinkDiffGroup[] = [
    ...modified.map((profile) => {
      const old = oldById.get(profile.id)!
      const urlChanged = old.baseUrl !== profile.baseUrl
      const keyKept = old.apiKey === profile.apiKey && Boolean(profile.apiKey)
      const rows: ImportLinkDiffRow[] = []
      if (old.name !== profile.name) rows.push({ label: 'Name', before: literal(clip(old.name)), after: literal(clip(profile.name)) })
      if (urlChanged) rows.push({ label: 'API address', before: literal(formatUrl(old)), after: literal(formatUrl(profile)) })
      if (old.model !== profile.model) rows.push({ label: 'Model', before: literal(clip(old.model)), after: literal(clip(profile.model)) })
      rows.push(...fieldRows(old, profile, true))
      // Identify the key's source without displaying its value.
      if (old.apiKey !== profile.apiKey) rows.push({ label: 'API Key', before: old.apiKey ? { text: 'Saved key', hint: true } : empty, after: profile.apiKey ? { text: 'Key from link', hint: true } : empty })
      else if (keyKept) rows.push({ label: 'API Key', note: urlChanged ? 'The saved API key will be sent to the new API address' : 'The profile will keep using its saved API key' })
      if (hidden(old) !== hidden(profile)) rows.push({ label: 'Other settings', note: 'Other profile settings will also change' })
      return {
        title: `Update profile “${name(old.name)}”`,
        // Flag the change when a stored key will be sent to a new host.
        keyReuse: urlChanged && keyKept ? true : undefined,
        rows,
      }
    }),
    ...added.map((profile) => {
      // Compare against a minimal profile from the same provider to show fields the link actually sets. Include the default image model for legacy URL imports.
      const base = normalizeSettings({
        ...next,
        profiles: [{ id: profile.id, name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey, model: profile.model, imageGenerationModel: createDefaultOpenAIProfile().imageGenerationModel }],
      }).profiles.find((item) => item.id === profile.id) ?? profile
      return {
        title: `Add profile “${name(profile.name)}”`,
        rows: [
          { label: 'API address', after: literal(formatUrl(profile)) },
          { label: 'Model', after: literal(clip(profile.model)) },
          ...fieldRows(base, profile, false),
          profile.apiKey ? { label: 'API Key', after: { text: 'Key from link', hint: true } } : { label: 'API Key', note: 'The link does not contain an API key' },
        ],
      }
    }),
  ]
  const count = modified.length + added.length
  const restoredNames = [...restoredProviders, ...restoredProfiles].map((item) => name(item.name))

  const switched = next.activeProfileId !== current.activeProfileId
    ? next.profiles.find((profile) => profile.id === next.activeProfileId)
    : undefined
  // A single profile needs only the trust reminder above its details. With multiple profiles, count nonempty groups and give a combined total when both types change.
  const counts = [
    ...(modified.length ? [`update ${modified.length}`] : []),
    ...(added.length ? [`add ${added.length}`] : []),
  ]
  const summary = count === 1
    ? 'Import only links you trust.'
    : count
      ? `This link will ${counts.join(' and ')} profiles${counts.length > 1 ? ` (${count} total)` : ''}. Import only links you trust.`
      : providerCounts.length
        ? `This link will ${providerCounts.join(' and ')} custom ${providerNames.length + modifiedProviderNames.length === 1 ? 'provider' : 'providers'}. Import only links you trust.`
        : switched
          ? `A matching profile exists. Importing will switch to “${name(switched.name)}”.`
          : restoredNames.length
            ? 'The link will restore deleted preset profiles.'
            : 'The link will leave your settings as they are because the profiles already exist or the deployment restricts imports.'

  return {
    hasConfigChanges: count + providerCounts.length + restoredNames.length > 0,
    summary,
    notes: [
      ...(restoredNames.length ? [`Restore preset profile: ${restoredNames.join(', ')}`] : []),
      ...(modifiedProviderNames.length ? [`Update custom provider: ${modifiedProviderNames.join(', ')}`] : []),
      ...(providerNames.length ? [`Add custom provider: ${providerNames.join(', ')}`] : []),
      // If only provider definitions change, describe them in the summary and mention profile switching in a note.
      ...(!count && providerCounts.length && switched ? [`Switch to “${name(switched.name)}” after importing`] : []),
    ],
    groups,
  }
}
