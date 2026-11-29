import { GIF_FRAME_COUNT_RANGE, GIF_FRAME_DURATION_RANGE, IMAGE_COMPLEXITIES, type ApiProfile, type AppSettings, type ImageParameterControl, type TaskParams } from '../types'
import { getCustomProviderDefinition } from './apiProfiles'
import { customProviderSupportsNativeTransparentBackground } from './customProviderCapabilities'
import { getImageModelFamily, supportsGrokQuality } from './imageModels'
import { getImageModelOptions } from './imageModelParams'
import { resolveCustomProviderModel } from './imageProviderMappings'
import { getImageSearchSupport, getImageThinkingSupport } from './imageSearch'
import { getImageOutputOptions } from './paramCompatibility'
import { isPresetProfileLocked } from './presetConfig'
import { calculateImageSize, SIZE_TIERS, SIZE_RATIOS, SIZE_LIMIT_TEXT, CODEX_CLI_SIZE_LIMIT_TEXT, SEEDREAM_SIZE_LIMIT_TEXT } from './size'

/** Shared options for the UI and CLI. Query context affects availability without changing settings. */
export function getImageParameterControls(settings: AppSettings, profile: ApiProfile, params: TaskParams, context: { hasInputImages?: boolean; agent?: boolean } = {}) {
  const family = getImageModelFamily(profile)
  const provider = getCustomProviderDefinition(settings, profile.provider)
  const imageSize = provider ? resolveCustomProviderModel(provider, profile.model).imageSize : undefined
  const sizeMode = imageSize?.mode ?? (family === 'seedream' ? 'seedream' : family ? 'aspect-ratio' : 'pixels')
  const modelOptions = getImageModelOptions(profile, imageSize)
  const output = getImageOutputOptions(settings, profile, params, context)
  const disabled = output.disabled
  const search = getImageSearchSupport(profile, provider)
  const thinking = getImageThinkingSupport(profile, provider)
  const fal = profile.provider === 'fal'
  const transparentReason = output.transparentReason
  const hasBackground = !family || family === 'seedream'
  const localBackground = profile.transparentBackgroundMethod === 'local' && (output.format === 'png' || output.format === 'webp')
  const localBackgroundHint = !localBackground ? undefined
    : !isPresetProfileLocked(profile.id) && (!provider || customProviderSupportsNativeTransparentBackground(provider, profile.model))
      ? 'Uses local post-processing. Change it under “Settings → API Profiles”'
      : 'Uses local post-processing'
  const showTransparent = !transparentReason
  const resolutions = imageSize?.mode === 'aspect-ratio' ? imageSize.resolutions
    : family === 'seedream' ? modelOptions.resolutions
    : family === 'grok' ? fal ? ['1K', '1.5K', '2K'] : ['1K', '2K'] : ['512', '1K', '2K', '4K']
  const parameters: Record<keyof TaskParams, ImageParameterControl> = {
    size: {
      type: 'string', visible: sizeMode !== 'aspect-ratio',
      disabledReason: sizeMode === 'aspect-ratio' ? 'This profile uses aspect_ratio and resolution' : undefined,
      options: sizeMode === 'aspect-ratio' ? [] : [
        { label: 'auto', value: 'auto', disabledReason: disabled.autoSize },
        ...(sizeMode === 'seedream' ? modelOptions.resolutions.map((value) => ({ label: value, value }))
          : SIZE_TIERS.filter((tier) => !profile.codexCli || tier === '1K').flatMap((tier) => SIZE_RATIOS.flatMap((ratio) => {
            const value = calculateImageSize(tier, ratio.value)
            return value ? [{ label: `${tier} ${ratio.label}`, value }] : []
          }))),
      ],
      hint: sizeMode === 'aspect-ratio' ? undefined : `Enter dimensions such as 1536x1024. The options are common presets. ${sizeMode === 'seedream' ? SEEDREAM_SIZE_LIMIT_TEXT : profile.codexCli ? CODEX_CLI_SIZE_LIMIT_TEXT : SIZE_LIMIT_TEXT}`,
    },
    aspect_ratio: {
      type: 'enum', visible: sizeMode !== 'pixels',
      disabledReason: sizeMode === 'pixels' ? 'This profile uses size for pixel dimensions' : undefined,
      options: sizeMode === 'pixels' ? [] : modelOptions.ratios.map((value) => ({ label: value, value })),
    },
    resolution: {
      type: 'enum', visible: sizeMode !== 'pixels',
      disabledReason: sizeMode === 'pixels' ? 'This profile uses size for pixel dimensions' : !modelOptions.resolutions.length ? 'This model does not support the resolution setting' : undefined,
      options: sizeMode === 'pixels' ? [] : resolutions.map((value) => ({ label: value, value, disabledReason: modelOptions.resolutions.includes(value) ? undefined : 'This model does not support this resolution' })),
    },
    quality: {
      type: 'enum', visible: !family || family === 'grok',
      disabledReason: family === 'grok' ? supportsGrokQuality(profile.model) ? undefined : 'This model does not support the quality setting'
        : family ? 'This model does not use the quality setting' : profile.codexCli ? 'Codex CLI does not support the quality setting' : undefined,
      options: family === 'grok' ? ['auto', 'low', 'medium'].map((value) => ({ label: value, value })) : [
        { label: 'auto', value: 'auto', disabledReason: disabled.autoQuality },
        ...['low', 'medium', 'high'].map((value) => ({ label: value, value })),
        ...['xhigh', 'max'].map((value) => ({ label: value, value, disabledReason: disabled.extendedQuality })),
      ],
    },
    output_format: {
      type: 'enum', visible: !family || family === 'seedream',
      disabledReason: family === 'gemini' || family === 'grok' ? 'This model outputs PNG only' : disabled.outputFormat,
      options: family ? (family === 'seedream' ? ['png', 'jpeg'] : ['png']).map((value) => ({ label: value.toUpperCase(), value })) : [
        { label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpeg' }, { label: 'WebP', value: 'webp' },
        { label: 'SVG', value: 'svg', disabledReason: disabled.svg }, { label: 'GIF', value: 'gif', disabledReason: disabled.gif },
      ],
    },
    n: { type: 'integer', visible: true, min: 1, max: output.limit, disabledReason: context.agent ? 'In Agent mode, the model decides how many images to generate' : undefined },
    complexity: { type: 'enum', visible: !family, options: IMAGE_COMPLEXITIES.map((value) => ({ label: value, value })), disabledReason: family ? 'This model does not use the complexity setting' : disabled.complexity },
    output_compression: {
      type: 'integer', visible: !family && !showTransparent, min: 0, max: 100, nullable: true,
      disabledReason: output.compressionReason,
    },
    moderation: { type: 'enum', visible: !family, options: ['auto', 'low'].map((value) => ({ label: value, value })), disabledReason: family ? 'This model does not use the moderation setting' : fal ? 'fal.ai does not support the moderation setting' : disabled.moderation },
    transparent_output: { type: 'boolean', visible: !hasBackground && showTransparent, disabledReason: transparentReason, hint: family === 'gemini' || family === 'grok' ? 'Uses local post-processing to remove the background' : undefined },
    background: {
      type: 'enum', visible: hasBackground && !context.agent, hint: localBackgroundHint,
      disabledReason: !hasBackground ? 'This profile uses transparent_output to control transparency' : context.agent ? 'Background options are unavailable in Agent mode' : undefined,
      options: (['auto', 'transparent', 'opaque'] as const).filter((value) => showTransparent || value !== 'transparent').map((value) => ({ label: value === 'auto' ? 'Auto' : value === 'transparent' ? 'Transparent' : 'Opaque', value })),
    },
    watermark: { type: 'boolean', visible: family === 'seedream', disabledReason: family === 'seedream' ? undefined : 'This model does not use the watermark setting' },
    google_search: { type: 'boolean', visible: family === 'gemini', disabledReason: search.googleSearch },
    image_search: { type: 'boolean', visible: family === 'gemini', disabledReason: search.imageSearch },
    thinking_level: {
      type: 'enum', visible: family === 'gemini', disabledReason: family !== 'gemini' ? 'This model does not offer thinking levels' : thinking.reason,
      options: ['auto', 'minimal', 'low', 'medium', 'high'].map((value) => ({ label: value, value, disabledReason: value === 'auto' || thinking.levels.includes(value) ? undefined : 'This model does not support this thinking level' })),
    },
    frame_count: { type: 'integer', visible: !family && output.format === 'gif', ...GIF_FRAME_COUNT_RANGE, disabledReason: output.format !== 'gif' || family ? 'Frame count is available for GIF output' : disabled.gif },
    frame_duration_ms: { type: 'integer', visible: !family && output.format === 'gif', ...GIF_FRAME_DURATION_RANGE, disabledReason: output.format !== 'gif' || family ? 'Frame duration is available for GIF output' : disabled.gif },
  }
  return { output, sizeMode, imageSize, disabledReasons: disabled, parameters }
}
