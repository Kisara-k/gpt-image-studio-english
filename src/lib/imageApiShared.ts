import { OUTPUT_FORMATS, type ApiProfile, type AppSettings, type ImageSearchGrounding, type ResponsesOutputItem, type TaskParams, type TaskRecord } from '../types'
import { blobToDataUrl } from './dataUrl'
import { DEFAULT_SVG_MODEL } from './imageModels'
import { apiFetch, isTauri } from './platform'

export const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  gif: 'image/gif',
}

export function getRequestBackground(params: TaskParams, nativeTransparentBackground?: boolean) {
  if (nativeTransparentBackground) return 'transparent'
  if (params.background === 'transparent') return 'opaque'
  return params.background
}

/** GPT Image 2.6 complexity, SVG, and GIF fields. Images API and Responses image tool requests share their representation. */
export function applyGptImage26Params(target: Record<string, unknown>, params: TaskParams, profile: ApiProfile) {
  if (profile.codexCli && profile.provider !== 'fal') return
  if (params.complexity !== 'auto') target.complexity = params.complexity
  if (params.output_format === 'svg') {
    const model = profile.svgModel?.trim() || (target.type === 'image_generation' ? undefined : DEFAULT_SVG_MODEL)
    if (model || profile.svgReasoningEffort) {
      target.svg = {
        ...(model ? { model } : {}),
        ...(profile.svgReasoningEffort ? { reasoning: { effort: profile.svgReasoningEffort } } : {}),
      }
    }
  }
  if (params.output_format === 'gif') {
    target.frame_count = params.frame_count
    target.frame_duration_ms = params.frame_duration_ms
  }
}

export const MAX_MASK_EDIT_FILE_BYTES = 50 * 1024 * 1024
export const MAX_IMAGE_INPUT_PAYLOAD_BYTES = 512 * 1024 * 1024
export const PROMPT_REWRITE_GUARD_PREFIX = 'Treat everything after this line as one complete image-generation prompt, including the resolution instruction. Follow it exactly without rewriting or omitting anything:'

export interface CallApiOptions {
  signal?: AbortSignal
  settings: AppSettings
  prompt: string
  params: TaskParams
  nativeTransparentBackground?: boolean
  /** Input image data URLs. */
  inputImageDataUrls: string[]
  /** Original URLs aligned with inputImageDataUrls. Use null when an image was not added by URL. */
  inputImageUrls?: (string | null)[]
  maskDataUrl?: string
  /** Transparent annotation layer on the first image, supported by the Images API edit endpoint. */
  markupDataUrl?: string
  skipCodexCliSizePrompt?: boolean
  onPromptHintsPrepared?: (hints: TaskRecord['promptHints']) => void
  onFalRequestEnqueued?: (request: { requestId: string; endpoint: string }) => void
  onCustomTaskEnqueued?: (task: { taskId: string }) => void
  onPartialImage?: (partial: { image: string; partialImageIndex?: number; requestIndex?: number }) => void
}

export interface CallApiResult {
  searchGrounding?: ImageSearchGrounding[]
  /** Base64 data URLs. */
  images: string[]
  /** Actual parameters reported by the API. */
  actualParams?: Partial<TaskParams>
  /** Actual parameters per image. */
  actualParamsList?: Array<Partial<TaskParams> | undefined>
  /** Revised prompts reported by the API per image. */
  revisedPrompts?: Array<string | undefined>
  /** Original result URLs when the API does not return Base64. */
  rawImageUrls?: string[]
  /** Failed requests from a concurrent image batch. */
  failedRequests?: Array<{ requestIndex: number; error: string }>
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

export function isDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:')
}

export function normalizeBase64Image(value: string, fallbackMime: string): string {
  if (value.startsWith('data:')) return value
  const mime = value.startsWith('/9j/') ? 'image/jpeg' : value.startsWith('iVBORw0KGgo') ? 'image/png' : value.startsWith('UklGR') ? 'image/webp' : fallbackMime
  return `data:${mime};base64,${value}`
}

export function getResponsesImageResultBase64(result: ResponsesOutputItem['result']): string | undefined {
  const b64 = typeof result === 'string'
    ? result
    : result && typeof result === 'object'
    ? typeof result.b64_json === 'string'
      ? result.b64_json
      : typeof result.base64 === 'string'
      ? result.base64
      : typeof result.image === 'string'
      ? result.image
      : typeof result.data === 'string'
      ? result.data
      : ''
    : ''

  return b64.trim() ? b64 : undefined
}

function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

export function getDataUrlEncodedByteSize(dataUrl: string): number {
  return dataUrl.length
}

export function getDataUrlDecodedByteSize(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex < 0) return dataUrl.length

  const meta = dataUrl.slice(0, commaIndex)
  const payload = dataUrl.slice(commaIndex + 1)
  if (!/;base64/i.test(meta)) return decodeURIComponent(payload).length

  const normalized = payload.replace(/\s/g, '')
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding)
}

function assertMaxBytes(label: string, bytes: number, maxBytes: number) {
  if (bytes > maxBytes) {
    throw new Error(`${label} is too large: ${formatMiB(bytes)}, limit ${formatMiB(maxBytes)}`)
  }
}

export function assertImageInputPayloadSize(bytes: number) {
  assertMaxBytes('Total image input size', bytes, MAX_IMAGE_INPUT_PAYLOAD_BYTES)
}

export function assertMaskEditFileSize(label: string, bytes: number) {
  assertMaxBytes(label, bytes, MAX_MASK_EDIT_FILE_BYTES)
}

const IMAGE_TOOL_DROPPED_ERROR = /Tool choice 'required' must be specified with 'tools' parameter\./i
export const IMAGE_TOOL_DROPPED_HINT = 'Tip: This API may not forward image generation tool calls. Try an endpoint or model that supports the tool.'
export const IMAGE_FETCH_CORS_HINT = ' Copy the result URL from the link button or enable “Return Base64 image data”.'
export const STREAMING_UNSUPPORTED_HINT = 'Tip: This API may not support streaming. Try turning off “Streaming”.'
export const STREAMING_FORMAT_HINT = 'Tip: The API returned unrecognized stream data. Try turning off “Streaming”.'
export const TRANSPARENT_BACKGROUND_UNSUPPORTED_HINT = 'Tip: This API does not support native transparency for this model. Set “Transparency method” to “Local post-processing”.'

export function appendStreamingUnsupportedHint(message: string): string {
  return message ? `${message}\n${STREAMING_UNSUPPORTED_HINT}` : STREAMING_UNSUPPORTED_HINT
}

export function appendStreamingFormatHint(message: string): string {
  return message ? `${message}\n${STREAMING_FORMAT_HINT}` : STREAMING_FORMAT_HINT
}

export function maybeAppendTransparentBackgroundHint(message: string): string {
  if (!/transparent background is not supported for this model\.?/i.test(message)) return message
  return `${message}\n${TRANSPARENT_BACKGROUND_UNSUPPORTED_HINT}`
}

/** Some Responses proxies drop the image_generation tool but keep tool_choice, which causes an API error. */
export function maybeAppendImageToolDroppedHint(message: string): string {
  if (!IMAGE_TOOL_DROPPED_ERROR.test(message)) return message
  return `${message}\n${IMAGE_TOOL_DROPPED_HINT}`
}

/** Give timeout aborts a readable reason while preserving AbortError classification. */
export function createRequestTimeoutError(timeoutSeconds: number) {
  return new DOMException(`Request timed out after ${timeoutSeconds} seconds. Try again or increase the request timeout.`, 'AbortError')
}

/** Exclude status codes that cannot indicate streaming issues before adding a streaming hint. */
export function maybeAppendStreamingHint(message: string, status: number, streamImages?: boolean): string {
  const transparentMessage = maybeAppendTransparentBackgroundHint(message)
  if (transparentMessage !== message) return transparentMessage
  if (IMAGE_TOOL_DROPPED_ERROR.test(message)) return message
  if (/hosted image_generation cannot be forced/i.test(message)) return message
  if (!streamImages) return message
  if (status === 401 || status === 403 || status === 404 || status === 408 || status === 429 || status >= 500) {
    return message
  }
  return appendStreamingUnsupportedHint(message)
}

async function probeNoCorsReachability(url: string, timeoutMs = 8000): Promise<'opaque' | 'reachable' | 'failed'> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    })
    return response.type === 'opaque' ? 'opaque' : 'reachable'
  } catch {
    return 'failed'
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchImageUrlAsDataUrl(url: string, fallbackMime: string, signal?: AbortSignal): Promise<string> {
  if (isDataUrl(url)) return url

  let response: Response
  try {
    response = await apiFetch(url, {
      cache: 'no-store',
      signal,
    })
  } catch (err) {
    if (err instanceof TypeError) {
      // Desktop requests run in Rust and need neither browser CORS checks nor a no-cors probe.
      if (isTauri) throw new Error(`Could not download the image. The URL may have expired or the network may be unavailable. ${IMAGE_FETCH_CORS_HINT}`)
      const probe = await probeNoCorsReachability(url)
      if (probe === 'opaque') {
        throw new Error(`The image was generated, but the provider’s CORS settings blocked its download. ${IMAGE_FETCH_CORS_HINT}`)
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error(`Could not download the image because the network is unavailable. ${IMAGE_FETCH_CORS_HINT}`)
      }
      throw new Error(`Could not download the image. Check the URL, network, or provider CORS settings. ${IMAGE_FETCH_CORS_HINT}`)
    }
    throw err
  }

  if (!response.ok) {
    throw new Error(`Image download failed: HTTP ${response.status}`)
  }

  const blob = await response.blob()
  return blobToDataUrl(blob, fallbackMime)
}

const MODERATION_STAGE_LABELS: Record<string, string> = {
  input: 'Prompt or reference image',
  output: 'Generated result',
}

/** moderation_blocked errors may include the stage and broad categories. */
export function appendModerationDetails(message: string, details: unknown): string {
  if (!details || typeof details !== 'object') return message
  const record = details as Record<string, unknown>
  const stage = typeof record.moderation_stage === 'string' ? MODERATION_STAGE_LABELS[record.moderation_stage] : undefined
  const categories = Array.isArray(record.categories)
    ? record.categories.filter((item): item is string => typeof item === 'string' && Boolean(item))
    : []
  const parts = [
    stage ? `Blocked by: ${stage}` : '',
    categories.length ? `Category: ${categories.join(', ')}` : '',
  ].filter(Boolean)
  return parts.length ? `${message}\n${parts.join(', ')}` : message
}

export async function getApiErrorMessage(response: Response): Promise<string> {
  let errorMsg = `HTTP ${response.status}`
  const textResponse = response.clone()
  try {
    const errJson = await response.json()
    if (errJson.error?.message) errorMsg = appendModerationDetails(errJson.error.message, errJson.error.moderation_details)
    else if (typeof errJson.detail === 'string') errorMsg = errJson.detail
    else if (Array.isArray(errJson.detail)) errorMsg = errJson.detail.map((item: unknown) => typeof item === 'string' ? item : JSON.stringify(item)).join('\n')
    else if (typeof errJson.error === 'string') errorMsg = errJson.error
    else if (errJson.message) errorMsg = errJson.message
  } catch {
    try {
      errorMsg = await textResponse.text()
    } catch {
      /* ignore */
    }
  }
  return errorMsg
}

export function pickActualParams(source: unknown): Partial<TaskParams> {
  if (!source || typeof source !== 'object') return {}
  const record = source as Record<string, unknown>
  const actualParams: Partial<TaskParams> = {}

  if (typeof record.size === 'string') actualParams.size = record.size
  if (record.quality === 'auto' || record.quality === 'low' || record.quality === 'medium' || record.quality === 'high' || record.quality === 'xhigh' || record.quality === 'max') {
    actualParams.quality = record.quality
  }
  if (OUTPUT_FORMATS.includes(record.output_format as TaskParams['output_format'])) {
    actualParams.output_format = record.output_format as TaskParams['output_format']
  }
  if (typeof record.output_compression === 'number') actualParams.output_compression = record.output_compression
  if (record.moderation === 'auto' || record.moderation === 'low') actualParams.moderation = record.moderation
  if (typeof record.n === 'number') actualParams.n = record.n

  return actualParams
}

export function mergeActualParams(...sources: Array<Partial<TaskParams> | undefined>): Partial<TaskParams> | undefined {
  const merged = Object.assign({}, ...sources.filter((source) => source && Object.keys(source).length))
  return Object.keys(merged).length ? merged : undefined
}

function mergeConcurrentApiResults(results: PromiseSettledResult<CallApiResult>[]): CallApiResult {
  const successfulResults = results
    .filter((result): result is PromiseFulfilledResult<CallApiResult> => result.status === 'fulfilled')
    .map((result) => result.value)
  if (!successfulResults.length) {
    const firstError = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')!
    throw firstError.reason
  }

  const images = successfulResults.flatMap((result) => result.images)
  const actualParamsList = successfulResults.flatMap((result) =>
    result.actualParamsList?.length ? result.actualParamsList : result.images.map(() => result.actualParams),
  )
  const revisedPrompts = successfulResults.flatMap((result) =>
    result.revisedPrompts?.length ? result.revisedPrompts : result.images.map(() => undefined),
  )
  const rawImageUrls = successfulResults.flatMap((result) => result.rawImageUrls ?? [])
  const searchGrounding = successfulResults.flatMap((result) => result.searchGrounding ?? [])
  const failedRequests = results.flatMap((result, requestIndex) =>
    result.status === 'rejected' ? [{ requestIndex, error: result.reason instanceof Error ? result.reason.message : String(result.reason) }] : [],
  )

  return {
    images,
    actualParams: mergeActualParams(successfulResults[0].actualParams ?? {}, { n: images.length }),
    actualParamsList,
    revisedPrompts,
    ...(rawImageUrls.length ? { rawImageUrls } : {}),
    ...(searchGrounding.length ? { searchGrounding } : {}),
    ...(failedRequests.length ? { failedRequests } : {}),
  }
}

export async function callConcurrentImageRequests(opts: CallApiOptions, callSingle: (options: CallApiOptions) => Promise<CallApiResult>) {
  const results = await Promise.allSettled(Array.from({ length: opts.params.n }, (_, requestIndex) => callSingle({
    ...opts,
    params: { ...opts.params, n: 1 },
    onPartialImage: opts.onPartialImage
      ? (partial) => opts.onPartialImage?.({ ...partial, requestIndex })
      : undefined,
  })))
  return mergeConcurrentApiResults(results)
}
