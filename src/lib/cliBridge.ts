import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { GIF_FRAME_COUNT_RANGE, GIF_FRAME_DURATION_RANGE, IMAGE_COMPLEXITIES, OUTPUT_FORMATS, type ApiProfile, type AppSettings, type InputImage, type TaskParams, type TaskRecord } from '../types'
import {
  createDefaultOpenAIProfile,
  createSettingsForApiProfile,
  getActiveApiProfile,
  getCustomProviderDefinition,
  migrateLegacyGrokProfile,
  normalizeSettings,
  resolveApiProfileModel,
  splitModelList,
  switchApiProfileProvider,
  validateApiProfile,
} from './apiProfiles'
import { requestBrowserNotificationPermission } from './browserNotification'
import { ensureImageCached, ensureImageDimensionsCached } from './imageCache'
import { toReferenceImage } from './inputImages'
import { assertInputImageLimit, getInputImageLimit } from './inputImageLimits'
import { getMaskDisabledReason, normalizeParamsForSettings } from './paramCompatibility'
import { getImageParameterControls } from './imageParameterControls'
import { getImageModelFamily } from './imageModels'
import { getImageModelOptions } from './imageModelParams'
import { resolveCustomProviderModel } from './imageProviderMappings'
import { getTaskOutputSlots } from './taskState'
import { getActualRatioAndResolution, normalizeSeedreamImageSize, SEEDREAM_RESOLUTIONS } from './size'
import { getProxySetting, setProxySetting } from './networkProxy'
import { getPresetProfileIds, isPresetConfigOnlyEnabled, isPresetProfileLocked, isPresetProvider, isPresetProviderLocked } from './presetConfig'
import {
  buildCustomProvider,
  getApiProfileDeleteBlock,
  getCustomProviderDeleteBlock,
  newId,
  prepareSettingsForCommit,
  removeApiProfile,
  removeCustomProvider,
} from './settingsActions'
import { createInputImageFromFile, removeTaskOutput, submitTask, useStore, waitForTaskSettled } from '../store'

// Desktop CLI command handler. See src-tauri/src/cli.rs.
// Commands share the app's settings, parameters, and history actions so changes appear immediately.

interface CliRequest {
  id: number
  tool: string
  arguments: Record<string, unknown>
}

/** text is the readable result and data is JSON. files lists output paths and names used when copying with --output. */
interface CliReply {
  text: string
  data: unknown
  files?: Array<{ path: string, name: string }>
}

// Shared get_settings and update_settings preferences. Read legacy profile fields from the active profile.
// Dedicated commands update profiles, custom providers, and active profile selection.
const SETTING_KEYS = [
  'providerOrder', 'clearInputAfterSubmit', 'persistInputOnRestart', 'reuseTaskApiProfileTemporarily', 'alwaysShowRetryButton',
  'saveTasksToActiveFavoriteCollection', 'retryMode', 'allowPromptRewrite', 'imagePromptHints', 'taskCompletionNotification', 'autoCheckUpdate', 'writeLogFile', 'enterSubmit',
  'privacyModeShortcut', 'colorMode', 'uiFont', 'uiFontName', 'monoFont', 'monoFontName', 'showBatchPrompt', 'batchPromptEnabled',
  'batchPromptMode', 'batchPromptConcurrencyLimited', 'batchPromptConcurrency', 'referenceImageEditAction', 'zipDownloadRoutes',
  'saveLocationMode', 'agentScrollToBottomAfterSubmit', 'agentMaxToolRounds', 'agentWebSearch', 'agentMathFormattingPrompt',
  'agentApiConfigMode', 'agentTextProfileId', 'agentImageProfileId',
] satisfies Array<keyof AppSettings>

const PROFILE_FIELDS = new Set([
  'name', 'provider', 'baseUrl', 'apiKey', 'model', 'selectedModel', 'imageGenerationModel', 'timeout', 'apiMode',
  'reasoningEffort', 'codexCli', 'apiProxy', 'responseFormatB64Json', 'streamImages', 'streamPartialImages', 'transparentBackgroundMethod', 'svgModel', 'svgReasoningEffort',
])

const QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']

const text = (value: string): CliReply => ({ text: value, data: { message: value } })
const json = (value: unknown): CliReply => ({ text: JSON.stringify(value, null, 2), data: value })

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function getSettings() {
  return normalizeSettings(useStore.getState().settings)
}

/** Normalize settings and use the store save path so the response reflects the values actually saved. */
function commit(next: AppSettings) {
  useStore.getState().setSettings(prepareSettingsForCommit(next))
  return getSettings()
}

/** Report whether a key is set without returning it. */
function describeProfile(settings: AppSettings, profile: ApiProfile) {
  const { apiKey, providerDrafts, ...rest } = profile
  return {
    ...rest,
    apiKeySet: Boolean(apiKey.trim()),
    models: splitModelList(profile.model),
    active: profile.id === settings.activeProfileId,
    preset: getPresetProfileIds().has(profile.id),
    locked: isPresetProfileLocked(profile.id),
  }
}

/** Validate generation parameters and return only the supplied fields. */
function parseParams(args: Record<string, unknown>, settings = getSettings(), hasInputImages?: boolean) {
  const profile = getActiveApiProfile(settings)
  const provider = getCustomProviderDefinition(settings, profile.provider)
  const imageSize = provider ? resolveCustomProviderModel(provider, profile.model).imageSize : undefined
  const family = getImageModelFamily(profile)
  const options = imageSize?.mode === 'pixels' || (!imageSize && !family) ? null : getImageModelOptions(profile, imageSize)
  const patch: Partial<TaskParams> = {}
  if (args.size !== undefined && (args.aspect_ratio !== undefined || args.resolution !== undefined)) {
    throw new Error('Set size separately from aspect_ratio and resolution')
  }
  if (args.size !== undefined) {
    if (typeof args.size !== 'string' || !args.size.trim()) throw new Error('size must be a non-empty string')
    if (options && (family !== 'seedream' || imageSize?.mode === 'aspect-ratio')) throw new Error('This profile uses aspect_ratio and resolution')
    patch.size = args.size.trim()
    if (family === 'seedream' && !imageSize) {
      const size = patch.size.toUpperCase()
      if (size === 'AUTO' || (SEEDREAM_RESOLUTIONS as readonly string[]).includes(size)) {
        patch.aspect_ratio = 'auto'
        if (size !== 'AUTO') patch.resolution = size
      } else {
        if (!normalizeSeedreamImageSize(patch.size)) throw new Error(`Seedream size must be auto, ${SEEDREAM_RESOLUTIONS.join(', ')}, or positive integer dimensions such as 1281x721`)
        patch.aspect_ratio = 'custom'
        patch.resolution = undefined
      }
    }
  }
  if (args.aspect_ratio !== undefined) {
    if (!options) throw new Error('This profile uses pixel dimensions. Set size')
    if (typeof args.aspect_ratio !== 'string' || !options.ratios.includes(args.aspect_ratio.trim())) throw new Error(`Allowed aspect_ratio values: ${options.ratios.join(', ')}`)
    patch.aspect_ratio = args.aspect_ratio.trim()
  }
  if (args.resolution !== undefined) {
    if (!options?.resolutions.length) throw new Error('This profile does not support the resolution setting')
    if (typeof args.resolution !== 'string' || !options.resolutions.includes(args.resolution.trim().toUpperCase())) throw new Error(`Allowed resolution values: ${options.resolutions.join(', ')}`)
    patch.resolution = args.resolution.trim().toUpperCase()
    if (family === 'seedream' && useStore.getState().params.aspect_ratio === 'custom' && patch.aspect_ratio === undefined) patch.aspect_ratio = 'auto'
  }
  if (args.quality !== undefined) {
    if (typeof args.quality !== 'string' || !QUALITIES.includes(args.quality)) throw new Error(`Allowed quality values: ${QUALITIES.join(', ')}`)
    patch.quality = args.quality as TaskParams['quality']
  }
  if (args.complexity !== undefined) {
    if (!IMAGE_COMPLEXITIES.includes(args.complexity as TaskParams['complexity'])) throw new Error(`Allowed complexity values: ${IMAGE_COMPLEXITIES.join(', ')}`)
    patch.complexity = args.complexity as TaskParams['complexity']
  }
  if (args.output_format !== undefined) {
    if (!OUTPUT_FORMATS.includes(args.output_format as TaskParams['output_format'])) throw new Error(`Allowed output_format values: ${OUTPUT_FORMATS.join(', ')}`)
    patch.output_format = args.output_format as TaskParams['output_format']
  }
  for (const [key, range] of [['frame_count', GIF_FRAME_COUNT_RANGE], ['frame_duration_ms', GIF_FRAME_DURATION_RANGE]] as const) {
    const value = args[key]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isInteger(value) || value < range.min || value > range.max) {
      throw new Error(`${key} must be an integer from ${range.min} to ${range.max}`)
    }
    patch[key] = value
  }
  if (args.moderation !== undefined) {
    if (args.moderation !== 'auto' && args.moderation !== 'low') throw new Error('moderation must be auto or low')
    patch.moderation = args.moderation
  }
  if (args.output_compression !== undefined) {
    const value = args.output_compression
    if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100)) {
      throw new Error('output_compression must be an integer from 0 to 100 or null')
    }
    patch.output_compression = value
  }
  if (args.n !== undefined) {
    if (typeof args.n !== 'number' || !Number.isInteger(args.n) || args.n < 1) throw new Error('n must be a positive integer')
    patch.n = args.n
  }
  if (args.transparent_output !== undefined) {
    if (typeof args.transparent_output !== 'boolean') throw new Error('transparent_output must be true or false')
    patch.transparent_output = args.transparent_output
    if (!family || family === 'seedream') patch.background = args.transparent_output ? 'transparent' : 'opaque'
  }
  if (args.watermark !== undefined && family === 'seedream') {
    if (typeof args.watermark !== 'boolean') throw new Error('watermark must be true or false')
    patch.watermark = args.watermark
  }
  if (args.background !== undefined && (!family || family === 'seedream')) {
    if (args.background !== 'auto' && args.background !== 'transparent' && args.background !== 'opaque') throw new Error('background must be auto, transparent, or opaque')
    patch.background = args.background
    patch.transparent_output = args.background === 'transparent'
  }
  if (patch.output_format === 'jpeg' && patch.transparent_output) throw new Error('JPEG does not support transparent backgrounds')
  const controls = getImageParameterControls(settings, profile, { ...useStore.getState().params, ...patch }, { hasInputImages })
  for (const key of ['google_search', 'image_search'] as const) {
    if (args[key] === undefined) continue
    if (typeof args[key] !== 'boolean') throw new Error(`${key} must be true or false`)
    if (controls.parameters[key].disabledReason) throw new Error(controls.parameters[key].disabledReason)
    patch[key] = args[key]
  }
  if (args.thinking_level !== undefined) {
    if (controls.parameters.thinking_level.disabledReason) throw new Error(controls.parameters.thinking_level.disabledReason)
    if (!controls.parameters.thinking_level.options?.some((option) => option.value === args.thinking_level && !option.disabledReason)) throw new Error('This profile does not support that thinking level. Run parameters to list the available values')
    patch.thinking_level = args.thinking_level as TaskParams['thinking_level']
  }
  if (controls.output.transparent && controls.output.transparentReason && (hasInputImages !== undefined || patch.transparent_output)) {
    throw new Error(controls.output.transparentReason)
  }
  return patch
}

/** Image paths point into app storage. name is used for --output copies, with numbered suffixes for multiple images. */
async function imageFiles(ids: string[], fileNameBase: string) {
  const paths = await invoke<Array<string | null>>('image_paths', { ids })
  return paths.flatMap((path, idx) => {
    if (!path) return []
    const order = ids.length > 1 ? `-${String(idx + 1).padStart(2, '0')}` : ''
    return [{ path, name: `${fileNameBase}${order}${path.slice(path.lastIndexOf('.'))}` }]
  })
}

async function describeTaskOutputs(task: TaskRecord) {
  return Promise.all(getTaskOutputSlots(task).map(async (slot) => {
    if (!slot.imageId) return { index: slot.requestIndex + 1, error: slot.error }
    const dimensions = await ensureImageDimensionsCached(slot.imageId)
    const actual = getActualRatioAndResolution(dimensions ? `${dimensions.width}x${dimensions.height}` : undefined, task.params)
    return {
      index: slot.requestIndex + 1,
      image_id: slot.imageId,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
      aspect_ratio: actual.aspect_ratio ?? null,
      resolution: actual.resolution ?? null,
    }
  }))
}

async function generateImage(requestId: number, args: Record<string, unknown>): Promise<CliReply> {
  const prompts = (Array.isArray(args.prompts) ? args.prompts : [args.prompt])
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
  if (!prompts.length) throw new Error('Prompt is required')

  // Validate before calling submitTask so the CLI receives an error instead of only an in-app toast.
  const profileError = validateApiProfile(getActiveApiProfile(getSettings()))
  if (profileError) throw new Error(`The active API profile is incomplete: ${profileError}`)
  if (useStore.getState().batchProgress) throw new Error('A batch is being submitted. Try again when it finishes')

  const references = Array.isArray(args.reference_images) ? args.reference_images : []
  assertInputImageLimit(getActiveApiProfile(getSettings()), references.length)
  const params = parseParams(args, getSettings(), references.length > 0)
  const inputImages: InputImage[] = []
  for (const item of references) {
    if (typeof item !== 'string') throw new Error('An entry in the reference image list is invalid')
    if (item.startsWith('data:')) {
      // Use the same preparation as an image upload in the app.
      const blob = await (await fetch(item)).blob()
      const image = await createInputImageFromFile(new File([blob], 'image', { type: blob.type }))
      if (!image) throw new Error('Unrecognized reference image')
      inputImages.push(image)
      continue
    }
    const dataUrl = await ensureImageCached(item)
    if (!dataUrl) throw new Error(`Reference image ID not found: ${item}`)
    inputImages.push(await toReferenceImage(item, dataUrl))
  }

  if (Object.keys(params).length) useStore.getState().setParams(params)
  const taskIds = await submitTask({ input: { prompts, inputImages } })
  if (!taskIds.length) throw new Error('No task was created. Check the app for details')
  // If the CLI exits early, use the reported IDs to find results with history.
  await invoke('cli_progress', { id: requestId, text: `Task submitted: ${taskIds.join(', ')}` })
  await Promise.all(taskIds.map((id) => waitForTaskSettled(id, () => false)))
  const tasks = taskIds.map((id) => useStore.getState().tasks.find((task) => task.id === id))

  const files: Array<{ path: string, name: string }> = []
  const lines: string[] = []
  const results = []
  for (const [idx, task] of tasks.entries()) {
    const label = tasks.length > 1 ? `[${idx + 1}] ` : ''
    if (!task) {
      lines.push(`${label}Task ${taskIds[idx]} was deleted before it finished`)
      results.push({ task_id: taskIds[idx], status: 'deleted' })
      continue
    }
    if (task.status === 'error' || !task.outputImages.length) {
      const error = task.error || 'No images returned'
      lines.push(`${label}Task ${task.id} failed: ${error}`)
      results.push({ task_id: task.id, status: 'error', error })
      continue
    }
    const taskFiles = await imageFiles(task.outputImages, `task-${task.id}`)
    files.push(...taskFiles)
    const failed = task.outputErrors?.length ? `. Images that failed: ${task.outputErrors.length}` : ''
    lines.push(`${label}Task ${task.id} finished${failed}. Images:`, ...taskFiles.map((file) => `  ${file.path}`))
    results.push({ task_id: task.id, status: 'done', image_ids: task.outputImages, files: taskFiles.map((file) => file.path), failed_images: task.outputErrors?.length ?? 0, outputs: await describeTaskOutputs(task) })
  }
  if (taskIds.length < prompts.length) lines.push(`Batch submission stopped after starting ${taskIds.length} of ${prompts.length} tasks`)
  if (!files.length) throw new Error(lines.join('\n'))
  return { text: lines.join('\n'), data: { tasks: results, submitted: taskIds.length, requested: prompts.length, files: files.map((file) => file.path) }, files }
}

async function listHistory(args: Record<string, unknown>) {
  const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || 10)))
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0))
  const ids = Array.isArray(args.task_ids) ? args.task_ids.map(String) : null
  const all = useStore.getState().tasks
  const tasks = ids ? all.filter((task) => ids.includes(task.id)) : all.slice(offset, offset + limit)
  const missing = ids?.filter((id) => !all.some((task) => task.id === id)) ?? []
  return json({
    total: all.length,
    ...(missing.length ? { missing } : {}),
    tasks: await Promise.all(tasks.map(async (task) => ({
      task_id: task.id,
      status: task.status,
      prompt: task.prompt,
      params: task.params,
      profile: task.apiProfileName,
      model: task.apiModel,
      created_at: new Date(task.createdAt).toISOString(),
      reference_image_ids: task.inputImageIds,
      image_ids: task.outputImages,
      outputs: await describeTaskOutputs(task),
      files: (await imageFiles(task.outputImages, `task-${task.id}`)).map((file) => file.path),
      error: task.error,
    }))),
  })
}

async function getImage(args: Record<string, unknown>): Promise<CliReply> {
  const imageId = typeof args.image_id === 'string' ? args.image_id.trim() : ''
  const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
  const tasks = useStore.getState().tasks
  const task = imageId ? tasks.find((item) => item.outputImages.includes(imageId)) : tasks.find((item) => item.id === taskId)
  const ids = imageId ? [imageId] : task?.outputImages ?? []
  const files = await imageFiles(ids, task ? `task-${task.id}` : `image-${imageId.slice(0, 12)}`)
  if (!files.length) throw new Error(imageId || !taskId ? 'Image not found' : 'The task is missing or has no images')
  return { text: files.map((file) => file.path).join('\n'), data: { image_ids: ids, files: files.map((file) => file.path) }, files }
}

async function deleteTaskResult(args: Record<string, unknown>) {
  const task = useStore.getState().tasks.find((item) => item.id === args.task_id)
  if (!task) throw new Error('Task not found')
  if (task.status !== 'done') throw new Error('Only results from completed tasks can be deleted')
  if (typeof args.index !== 'number' || !Number.isSafeInteger(args.index) || args.index < 1) throw new Error('The result index must be an integer starting at 1')
  const outputs = getTaskOutputSlots(task)
  const output = outputs.find((slot) => slot.requestIndex + 1 === args.index)
  if (!output) throw new Error('Result not found. Run history to check the current indices')
  if (outputs.length <= 1) throw new Error('To remove the last result, delete the whole task in the app')
  if (!await removeTaskOutput(task.id, output)) throw new Error('Could not delete the result. Run history to check the results and try again')
  return { text: 'Result deleted', data: { task_id: task.id, deleted_index: args.index }, files: [] }
}

function describeParameters(args: Record<string, unknown>) {
  const settings = getSettings()
  if (args.all && (args.profile_id !== undefined || args.model !== undefined)) throw new Error('Use --all separately from --profile and --model')
  if (args.output_format !== undefined && !OUTPUT_FORMATS.includes(args.output_format as TaskParams['output_format'])) throw new Error(`Allowed output_format values: ${OUTPUT_FORMATS.join(', ')}`)
  const selected = settings.profiles.find((profile) => profile.id === (args.profile_id ?? settings.activeProfileId))
  if (!args.all && !selected) throw new Error(`API profile not found: ${args.profile_id}`)
  const context = { hasInputImages: args.has_input_images === true }
  const profiles = args.all ? settings.profiles : [selected!]
  return {
    active_profile_id: settings.activeProfileId,
    context: { has_input_images: context.hasInputImages, output_format: args.output_format ?? useStore.getState().params.output_format },
    profiles: profiles.map((profile) => {
      const provider = getCustomProviderDefinition(settings, profile.provider)
      const models = args.all ? splitModelList(profile.model) : [args.model ?? resolveApiProfileModel(profile, undefined, provider).model]
      if (models.some((model) => typeof model !== 'string' || !splitModelList(profile.model).includes(model))) throw new Error(`The model is not in profile ${profile.name}`)
      return {
        id: profile.id, name: profile.name, provider: profile.provider,
        models: (models as string[]).map((model) => {
          const resolved = resolveApiProfileModel(profile, model, provider)
          const params = normalizeParamsForSettings({ ...useStore.getState().params, ...(args.output_format !== undefined ? { output_format: args.output_format as TaskParams['output_format'] } : {}) }, createSettingsForApiProfile(settings, resolved), context)
          const controls = getImageParameterControls(settings, resolved, params, context)
          const maskReason = getMaskDisabledReason(resolved, params.output_format)
          return {
            model, size_mode: controls.sizeMode,
            parameters: Object.fromEntries((Object.keys(controls.parameters) as Array<keyof TaskParams>).map((key) => {
              const control = controls.parameters[key]
              return [key, {
                type: control.type, value: params[key] ?? (control.type === 'boolean' ? false : key === 'thinking_level' ? 'auto' : null), visible: control.visible, enabled: !control.disabledReason,
                ...(control.disabledReason ? { disabled_reason: control.disabledReason } : {}),
                ...(control.options ? { options: control.options.map((option) => ({ value: option.value, label: option.label, enabled: !control.disabledReason && !option.disabledReason, ...(option.disabledReason ? { disabled_reason: option.disabledReason } : {}) })) } : {}),
                ...(control.min !== undefined ? { min: control.min, max: control.max } : {}),
                ...(control.nullable ? { nullable: true } : {}),
                ...(control.hint ? { hint: control.hint } : {}),
              }]
            })),
            reference_images: { max: getInputImageLimit(resolved) },
            mask: { enabled: !maskReason, ...(maskReason ? { disabled_reason: maskReason } : {}) },
          }
        }),
      }
    }),
  }
}

async function describeSettings() {
  const settings = getSettings()
  return {
    settings: Object.fromEntries(SETTING_KEYS.map((key) => [key, settings[key] ?? null])),
    params: useStore.getState().params,
    active_profile_id: settings.activeProfileId,
    profiles: settings.profiles.map((profile) => describeProfile(settings, profile)),
    custom_providers: settings.customProviders,
    proxy: await getProxySetting(),
    preset_config_only: isPresetConfigOnlyEnabled(),
  }
}

async function updateSettings(args: Record<string, unknown>) {
  const settings = getSettings()
  const patch = isObject(args.settings) ? args.settings : {}
  const unknown = Object.keys(patch).filter((key) => !(SETTING_KEYS as string[]).includes(key))
  if (unknown.length) throw new Error(`Unknown or read-only settings: ${unknown.join(', ')}`)
  const activeId = typeof args.active_profile_id === 'string' ? args.active_profile_id : undefined
  if (activeId !== undefined) {
    if (!settings.profiles.some((profile) => profile.id === activeId)) throw new Error(`API profile not found: ${activeId}`)
    if (isPresetConfigOnlyEnabled() && !getPresetProfileIds().has(activeId)) throw new Error('This app only allows preset API profiles')
  }
  // Request notification permission before enabling task notifications, as Settings does.
  if (patch.taskCompletionNotification === true && !settings.taskCompletionNotification) {
    const result = await requestBrowserNotificationPermission()
    if (!result.ok) throw new Error('Allow system notifications before enabling task notifications')
  }
  const params = isObject(args.params)
    ? parseParams(args.params, normalizeSettings({ ...settings, activeProfileId: activeId ?? settings.activeProfileId }))
    : {}
  if (isObject(args.proxy)) {
    const proxy = { ...await getProxySetting(), ...args.proxy }
    if (proxy.mode !== 'system' && proxy.mode !== 'none' && proxy.mode !== 'custom') throw new Error('proxy.mode must be system, none, or custom')
    if (typeof proxy.url !== 'string') throw new Error('proxy.url must be a string')
    await setProxySetting({ mode: proxy.mode, url: proxy.url })
  }

  if (Object.keys(patch).length || activeId !== undefined) {
    if (activeId !== undefined) useStore.getState().setReusedTaskApiProfile(null)
    commit({ ...settings, ...patch, ...(activeId !== undefined ? { activeProfileId: activeId } : {}) } as AppSettings)
  }
  if (Object.keys(params).length) useStore.getState().setParams(params)

  const saved = await describeSettings()
  return json({
    settings: Object.fromEntries(Object.keys(patch).map((key) => [key, saved.settings[key as keyof typeof saved.settings]])),
    params: saved.params,
    active_profile_id: saved.active_profile_id,
    proxy: saved.proxy,
  })
}

function saveApiProfile(args: Record<string, unknown>) {
  if (!isObject(args.profile)) throw new Error('profile must be an object')
  const settings = getSettings()
  const fields = migrateLegacyGrokProfile(args.profile, new Set(settings.customProviders.map((provider) => provider.id)))
  const unknown = Object.keys(fields).filter((key) => !PROFILE_FIELDS.has(key))
  if (unknown.length) throw new Error(`Unknown or read-only API profile fields: ${unknown.join(', ')}`)
  const id = typeof args.id === 'string' ? args.id : ''
  const existing = settings.profiles.find((profile) => profile.id === id)
  if (id && !existing) throw new Error(`API profile not found: ${id}`)
  if (!existing && isPresetConfigOnlyEnabled()) throw new Error('This app only allows preset API profiles. New profiles cannot be created')
  // Locked presets allow only API key and selected model changes.
  if (existing && isPresetProfileLocked(existing.id) && Object.keys(fields).some((key) => key !== 'apiKey' && key !== 'selectedModel')) {
    throw new Error('This preset API profile is locked. Only apiKey and selectedModel can be changed')
  }

  const base = existing ?? createDefaultOpenAIProfile({ id: newId('openai'), name: 'New profile' })
  const provider = typeof fields.provider === 'string' ? fields.provider : base.provider
  const customProvider = getCustomProviderDefinition(settings, provider)
  if (!['openai', 'google', 'xai', 'bytedance', 'sb2api-async', 'fal'].includes(provider) && !customProvider) throw new Error(`Provider not found: ${provider}`)
  const switched = provider === base.provider ? base : switchApiProfileProvider(base, provider, customProvider ?? undefined)
  const profile = { ...switched, ...fields, provider } as ApiProfile
  if (fields.selectedModel !== undefined && !splitModelList(profile.model).includes(String(fields.selectedModel))) {
    throw new Error(`selectedModel must be a model in this profile: ${splitModelList(profile.model).join(', ')}`)
  }

  const activate = args.activate === true || (!existing && args.activate !== false)
  if (activate) useStore.getState().setReusedTaskApiProfile(null)
  const saved = commit({
    ...settings,
    profiles: existing ? settings.profiles.map((item) => item.id === profile.id ? profile : item) : [...settings.profiles, profile],
    activeProfileId: activate ? profile.id : settings.activeProfileId,
  })
  const result = saved.profiles.find((item) => item.id === profile.id)
  if (!result) throw new Error('The app did not save the API profile')
  return json(describeProfile(saved, result))
}

function deleteApiProfile(args: Record<string, unknown>) {
  const id = String(args.id ?? '')
  const settings = getSettings()
  const block = getApiProfileDeleteBlock(settings, id)
  if (block) throw new Error(block)
  const state = useStore.getState()
  if (id === state.reusedTaskApiProfileId) state.setReusedTaskApiProfile(null)
  if (getPresetProfileIds().has(id)) state.dismissPresetProfile(id)
  const saved = commit(removeApiProfile(settings, id))
  return text(`API profile deleted. Active profile: ${getActiveApiProfile(saved).name} (${saved.activeProfileId})`)
}

function saveCustomProvider(args: Record<string, unknown>) {
  if (!isObject(args.provider)) throw new Error('provider must be an object')
  const settings = getSettings()
  const id = typeof args.id === 'string' ? args.id : null
  if (id && !settings.customProviders.some((item) => item.id === id)) throw new Error(`Custom provider not found: ${id}`)
  if (isPresetConfigOnlyEnabled() || (id && isPresetProviderLocked(id))) throw new Error('Preset providers cannot be edited')
  const provider = buildCustomProvider(args.provider, settings.customProviders, id)
  if (!id) useStore.getState().restorePresetProvider(provider.id)
  commit({
    ...settings,
    customProviders: id
      ? settings.customProviders.map((item) => item.id === id ? provider : item)
      : [...settings.customProviders, provider],
  })
  return text(`Saved custom provider “${provider.name}” (ID: ${provider.id})`)
}

function deleteCustomProvider(args: Record<string, unknown>) {
  const id = String(args.id ?? '')
  const settings = getSettings()
  const block = getCustomProviderDeleteBlock(settings, id)
  if (block) throw new Error(block)
  if (isPresetProvider(id)) useStore.getState().dismissPresetProvider(id)
  commit(removeCustomProvider(settings, id))
  return text('Custom provider deleted. Its API profiles switched to OpenAI-compatible')
}

async function runTool(request: CliRequest): Promise<CliReply> {
  const args = isObject(request.arguments) ? request.arguments : {}
  switch (request.tool) {
    case 'generate_image':
      return generateImage(request.id, args)
    case 'list_history':
      return listHistory(args)
    case 'get_image':
      return getImage(args)
    case 'delete_task_result':
      return deleteTaskResult(args)
    case 'get_settings':
      return json(await describeSettings())
    case 'get_parameters':
      return json(describeParameters(args))
    case 'update_settings':
      return updateSettings(args)
    case 'save_api_profile':
      return saveApiProfile(args)
    case 'delete_api_profile':
      return deleteApiProfile(args)
    case 'save_custom_provider':
      return saveCustomProvider(args)
    case 'delete_custom_provider':
      return deleteCustomProvider(args)
    default:
      throw new Error(`Unknown command: ${request.tool}`)
  }
}

/** Handle CLI requests forwarded by Rust and return a teardown function. */
export function installCliBridge() {
  const unlisten = listen<CliRequest>('cli-request', ({ payload }) => {
    runTool(payload).then(
      (result) => invoke('cli_respond', { id: payload.id, result }),
      (err) => invoke('cli_respond', { id: payload.id, error: err instanceof Error ? err.message : String(err) }),
    ).catch((err) => console.error('Could not send the CLI result:', err))
  })
  unlisten
    .then(() => invoke('cli_ready', { ready: true }))
    .catch((err) => console.error('Could not register the CLI request listener:', err))
  return () => {
    void unlisten.then((stop) => stop())
  }
}
