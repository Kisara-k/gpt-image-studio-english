// ===== Settings =====

export type ApiMode = 'images' | 'responses'
export const REASONING_EFFORT_VALUES = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningEffort = typeof REASONING_EFFORT_VALUES[number]
export type AppMode = 'gallery' | 'agent'
export type AgentApiConfigMode = 'off' | 'native' | 'hybrid'
export const ZIP_DOWNLOAD_ROUTE_VALUES = [
  'task-selection',
  'favorite-collection-selection',
  'image-context-menu-all',
  'task-detail-all',
  'task-detail-partial',
  'agent-round-all',
] as const
export type ZipDownloadRoute = typeof ZIP_DOWNLOAD_ROUTE_VALUES[number]
export const DEFAULT_ZIP_DOWNLOAD_ROUTES: ZipDownloadRoute[] = ['task-selection', 'favorite-collection-selection']
export type BuiltInApiProvider = 'openai' | 'google' | 'xai' | 'bytedance' | 'sb2api-async' | 'fal'
export type ApiProvider = BuiltInApiProvider | string
export type CustomProviderTemplate = 'http-image'
export const DEFAULT_STREAM_PARTIAL_IMAGES = 1
export const DEFAULT_AGENT_MAX_TOOL_ROUNDS = 15
/** Application reference limit when the model has no lower configured limit. */
export const MAX_INPUT_IMAGES = 16

export type CustomProviderRequestMethod = 'GET' | 'POST'
export type CustomProviderContentType = 'json' | 'multipart'
export type CustomProviderFileSource = 'inputImages' | 'mask'

export interface CustomProviderFileMapping {
  field: string
  source: CustomProviderFileSource
  array?: boolean
}

export interface CustomProviderResultMapping {
  imageUrlPaths?: string[]
  b64JsonPaths?: string[]
}

export interface CustomProviderSubmitMapping {
  path: string
  method?: CustomProviderRequestMethod
  contentType?: CustomProviderContentType
  query?: Record<string, string>
  body?: Record<string, unknown>
  omitValues?: Record<string, Array<string | number | boolean>>
  files?: CustomProviderFileMapping[]
  taskIdPath?: string
  result?: CustomProviderResultMapping
}

export interface CustomProviderPollMapping {
  path: string
  method?: CustomProviderRequestMethod
  query?: Record<string, string>
  intervalSeconds?: number
  statusPath: string
  successValues: string[]
  failureValues: string[]
  errorPath?: string
  result: CustomProviderResultMapping
}

export type CustomProviderImageSize = { mode: 'pixels' } | {
  mode: 'aspect-ratio'
  ratios: string[]
  resolutions: string[]
}

export interface CustomProviderDefinition {
  id: string
  name: string
  template?: CustomProviderTemplate
  imageSize?: CustomProviderImageSize
  submit: CustomProviderSubmitMapping
  editSubmit?: CustomProviderSubmitMapping
  poll?: CustomProviderPollMapping
  /** Match model IDs in order, with * wildcards, and use the entire endpoint mapping for the first match. */
  modelOverrides?: Array<{
    models: string[]
    imageSize?: CustomProviderImageSize
    submit: CustomProviderSubmitMapping
    editSubmit?: CustomProviderSubmitMapping
    poll?: CustomProviderPollMapping
  }>
}

export interface ApiProfile {
  id: string
  /** Default preset profile for this deployment. */
  isDefault?: boolean
  name: string
  /** Markdown description for the preset profile. */
  description?: string
  provider: ApiProvider
  baseUrl: string
  apiKey: string
  /** Comma-and-space separated model IDs. */
  model: string
  /** Model selected on the home screen. Fall back to the first model if it is absent from the list. */
  selectedModel?: string
  /** Show this profile in the home composer's model picker. */
  showInModelList?: boolean
  imageGenerationModel?: string
  timeout: number
  apiMode: ApiMode
  reasoningEffort?: ReasoningEffort
  codexCli: boolean
  apiProxy: boolean
  responseFormatB64Json?: boolean
  streamImages?: boolean
  streamPartialImages?: number
  transparentBackgroundMethod: 'api' | 'local'
  /** Text model that writes SVG output. Leave empty to use the default. */
  svgModel?: string
  svgReasoningEffort?: ReasoningEffort
  providerDrafts?: Partial<Record<ApiProvider, Partial<Pick<ApiProfile, 'baseUrl' | 'model' | 'imageGenerationModel' | 'apiMode' | 'reasoningEffort' | 'codexCli' | 'apiProxy' | 'responseFormatB64Json' | 'streamImages' | 'streamPartialImages' | 'transparentBackgroundMethod'>>>>
}

export interface PresetAgentConfig {
  apiConfigMode?: AgentApiConfigMode
  textProfileId?: string
  imageProfileId?: string
}

export interface PresetConfig {
  customProviders: CustomProviderDefinition[]
  profiles: ApiProfile[]
  agent?: PresetAgentConfig
}

/** Default action for Edit Image in a reference preview. */
export type ReferenceImageEditAction = 'ask' | 'sketch' | 'mask'

/** Desktop save preference. Ask for a location for each download or export, or save to the default folder. */
export type SaveLocationMode = 'ask' | 'default'

/** Whether retrying creates a task or replaces the original. */
export type RetryMode = 'new' | 'overwriteFailed' | 'overwriteAll'

/** default uses VITE_DEFAULT_UI_FONT or VITE_DEFAULT_MONO_FONT. builtin uses the font source specified by VITE_BUILTIN_FONT_SOURCE. */
export type FontMode = 'default' | 'builtin' | 'system' | 'custom'
export type ColorMode = 'system' | 'light' | 'dark'

/** Sketch request. An empty baseImageSrc starts a blank sketch. replaceImageId identifies the reference to replace on completion. */
export interface SketchBoardRequest {
  baseImageSrc: string | null
  replaceImageId?: string
}

/** Progress for the active batch. */
export interface BatchProgress {
  total: number
  started: number
  finished: number
}

/** Run batch prompts sequentially or concurrently up to the configured limit. */
export type BatchPromptMode = 'queue' | 'concurrent'

export interface AppSettings {
  /** Legacy single-profile fields for imports and URL parameters. Requests use the active profile. */
  baseUrl: string
  apiKey: string
  model: string
  timeout: number
  apiMode: ApiMode
  codexCli: boolean
  apiProxy: boolean
  streamImages?: boolean
  streamPartialImages?: number
  customProviders: CustomProviderDefinition[]
  providerOrder?: string[]
  clearInputAfterSubmit: boolean
  persistInputOnRestart: boolean
  promptLibraryLanguage: 'original' | 'en'
  reuseTaskApiProfileTemporarily: boolean
  alwaysShowRetryButton: boolean
  /** Add new tasks to the active favorites collection when created on its page. */
  saveTasksToActiveFavoriteCollection: boolean
  retryMode: RetryMode
  allowPromptRewrite: boolean
  imagePromptHints: boolean
  taskCompletionNotification: boolean
  /** Check GitHub for updates on startup. */
  autoCheckUpdate: boolean
  /** Desktop only. Write warnings and errors to the log file. */
  writeLogFile: boolean
  enterSubmit: boolean
  /** Shortcut for toggling Privacy Mode, such as Ctrl+Shift+H. Empty disables it. */
  privacyModeShortcut: string
  colorMode: ColorMode
  uiFont: FontMode
  /** Local font family used when uiFont is custom. */
  uiFontName: string
  monoFont: FontMode
  /** Local font family used when monoFont is custom. */
  monoFontName: string
  /** Whether to offer multi-prompt batch submission on the home screen. */
  showBatchPrompt: boolean
  /** Separate prompts with two blank lines in a batch. */
  batchPromptEnabled: boolean
  batchPromptMode: BatchPromptMode
  /** Limit concurrency by default. Disabling the limit submits all prompts at once. */
  batchPromptConcurrencyLimited: boolean
  batchPromptConcurrency: number
  referenceImageEditAction: ReferenceImageEditAction
  zipDownloadRoutes: ZipDownloadRoute[]
  /** Rust stores the desktop save folder separately from settings. */
  saveLocationMode: SaveLocationMode
  agentScrollToBottomAfterSubmit: boolean
  agentMaxToolRounds: number
  agentWebSearch: boolean
  agentMathFormattingPrompt: boolean
  agentApiConfigMode: AgentApiConfigMode
  agentTextProfileId?: string | null
  agentImageProfileId?: string | null
  profiles: ApiProfile[]
  activeProfileId: string
}

// ===== Task parameters =====

export const OUTPUT_FORMATS = ['png', 'jpeg', 'webp', 'svg', 'gif'] as const
export const IMAGE_COMPLEXITIES = ['auto', 'low', 'medium', 'high'] as const
export const GIF_FRAME_COUNT_RANGE = { min: 2, max: 16 }
export const GIF_FRAME_DURATION_RANGE = { min: 20, max: 2000 }

/** Disabled choices and their reasons in the parameters panel. Undefined means available. */
export interface ParamDisabledReasons {
  outputFormat?: string
  moderation?: string
  complexity?: string
  gif?: string
  svg?: string
  autoQuality?: string
  extendedQuality?: string
  autoSize?: string
}

export interface TaskParams {
  size: string
  aspect_ratio?: string
  resolution?: string
  google_search?: boolean
  image_search?: boolean
  thinking_level?: 'auto' | 'minimal' | 'low' | 'medium' | 'high'
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** With auto, omit the parameter so the model uses its default. */
  complexity: typeof IMAGE_COMPLEXITIES[number]
  output_format: typeof OUTPUT_FORMATS[number]
  output_compression: number | null
  moderation: 'auto' | 'low'
  n: number
  transparent_output: boolean
  background?: 'auto' | 'transparent' | 'opaque'
  watermark?: boolean
  /** GIF output only. */
  frame_count: number
  frame_duration_ms: number
}

export interface ImageParameterControl {
  type: 'string' | 'enum' | 'boolean' | 'integer'
  visible: boolean
  disabledReason?: string
  options?: Array<{ label: string; value: string; disabledReason?: string }>
  min?: number
  max?: number
  nullable?: boolean
  hint?: string
}

export const DEFAULT_PARAMS: TaskParams = {
  size: 'auto',
  quality: 'auto',
  complexity: 'auto',
  output_format: 'png',
  output_compression: null,
  moderation: 'auto',
  n: 1,
  transparent_output: false,
  background: 'auto',
  frame_count: 9,
  frame_duration_ms: 200,
}

// ===== Input images (UI) =====

export interface InputImage {
  /** IndexedDB image store ID, a SHA-256 hash. */
  id: string
  /** Preview data URL. */
  dataUrl: string
  /** Transparent sketch markup layer with the same dimensions as the original, referenced by image store ID. */
  markupImageId?: string
}

/** Reference image comment. x and y are fractions of the original image width and height from 0 to 1. */
export interface ImageComment {
  x: number
  y: number
  text: string
}

export interface MaskDraft {
  targetImageId: string
  maskDataUrl: string
  updatedAt: number
}

export interface AgentInputDraft {
  prompt: string
  inputImages: InputImage[]
  maskDraft: MaskDraft | null
  maskEditorImageId: string | null
  updatedAt?: number
}

// ===== Task records =====

export type TaskStatus = 'running' | 'done' | 'error'

export interface ImageSearchGrounding {
  renderedContent?: string
  sources: Array<{ uri: string; title: string; imageUri?: string; domain?: string }>
}

export interface TaskRecord {
  searchGrounding?: ImageSearchGrounding[]
  /** Image generation and search instructions added to the request. */
  promptHints?: { prefix: string; suffix: string }
  id: string
  prompt: string
  params: TaskParams
  /** Optional parameters available to this request profile, used to display defaults. */
  paramSupport?: { thinking: boolean; complexity: boolean }
  /** Provider type used for generation. */
  apiProvider?: ApiProvider
  /** API profile ID used for generation. */
  apiProfileId?: string
  /** Provider name used for generation. */
  apiProfileName?: string
  /** API mode used for generation. */
  apiMode?: ApiMode
  /** Model ID used for generation. */
  apiModel?: string
  /** fal.ai queue request ID for retrieving results after a disconnect. */
  falRequestId?: string
  /** fal.ai queue endpoint for checking status and results after a disconnect. */
  falEndpoint?: string
  /** Whether fal.ai generation is waiting for automatic recovery after a disconnect. */
  falRecoverable?: boolean
  /** Custom async provider's task ID for resuming result polling after restart. */
  customTaskId?: string
  /** Whether a custom async task is waiting for automatic recovery. */
  customRecoverable?: boolean
  /** Effective parameters reported by the API for showing differences from the request. */
  actualParams?: Partial<TaskParams>
  /** Effective parameters by output image ID in outputImages. */
  actualParamsByImage?: Record<string, Partial<TaskParams>>
  /** API-rewritten prompt by output image ID in outputImages. */
  revisedPromptByImage?: Record<string, string>
  /** Whether transparent background post-processing is enabled. */
  transparentOutput?: boolean
  /** Auxiliary transparency prompt sent to the API. */
  transparentPrompt?: string
  /** Original output image IDs before transparency processing, in outputImages order. */
  transparentOriginalImages?: string[]
  /** Image store IDs of the inputs. */
  inputImageIds: string[]
  maskTargetImageId?: string | null
  maskImageId?: string | null
  /** Image store ID of the markup layer sent with the first reference image. */
  markupImageId?: string | null
  /** Image store IDs of the outputs. */
  outputImages: string[]
  /** Failed output slots in a concurrent request. requestIndex is zero-based. */
  outputErrors?: Array<{ requestIndex: number; error: string }>
  /** Streamed intermediate image IDs kept only for troubleshooting or downloading on failure. */
  streamPartialImageIds?: string[]
  /** Original HTTP image URLs from the API when it returns URLs instead of base64. */
  rawImageUrls?: string[]
  /** Raw response JSON kept on parsing failure. */
  rawResponsePayload?: string
  status: TaskStatus
  error: string | null
  createdAt: number
  /** Start time of this generation attempt. Retries keep the original creation time. */
  startedAt?: number
  finishedAt: number | null
  /** Total elapsed time in milliseconds. */
  elapsed: number | null
  /** Whether the task is a favorite. */
  isFavorite?: boolean
  /** IDs of the favorites collections containing the task. */
  favoriteCollectionIds?: string[]
  /** Origin mode, Gallery or Agent. */
  sourceMode?: AppMode
  /** Agent conversation ID. */
  agentConversationId?: string
  /** Agent turn ID. */
  agentRoundId?: string
  /** Agent message ID. */
  agentMessageId?: string
  /** Agent image tool call ID. */
  agentToolCallId?: string
  /** Agent batch image tool call ID. */
  agentBatchCallId?: string
  /** Stable item ID within the Agent batch image tool call. */
  agentBatchItemId?: string
  /** Action performed by the Agent image tool. */
  agentToolAction?: 'generate' | 'edit' | 'auto' | string
}

export interface FavoriteCollection {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

// ===== Agent mode =====

export type AgentMessageRole = 'user' | 'assistant'
export type AgentRoundStatus = 'running' | 'done' | 'error'

export interface AgentMessage {
  id: string
  role: AgentMessageRole
  content: string
  roundId: string
  inputImageIds?: string[]
  maskTargetImageId?: string | null
  maskImageId?: string | null
  outputTaskIds?: string[]
  createdAt: number
}

export type LightboxContext = { type: 'input' } | {
  type: 'history'
  maskTargetImageId?: string | null
  maskImageId?: string | null
}

export interface AgentRound {
  id: string
  index: number
  parentRoundId?: string | null
  userMessageId: string
  assistantMessageId?: string
  prompt: string
  inputImageIds: string[]
  maskTargetImageId?: string | null
  maskImageId?: string | null
  outputTaskIds: string[]
  responseId?: string
  responseOutput?: ResponsesOutputItem[]
  status: AgentRoundStatus
  error: string | null
  createdAt: number
  finishedAt: number | null
}

export interface AgentConversation {
  id: string
  title: string
  activeRoundId?: string | null
  createdAt: number
  updatedAt: number
  rounds: AgentRound[]
  messages: AgentMessage[]
}

// ===== Images stored in IndexedDB =====

export interface StoredImage {
  id: string
  dataUrl: string
  /** Time when the image was first saved, in milliseconds. */
  createdAt?: number
  /** Image origin, either upload, API output, or mask. */
  source?: 'upload' | 'generated' | 'mask'
  /** Original width. */
  width?: number
  /** Original height. */
  height?: number
}

export interface StoredImageThumbnail {
  id: string
  /** List thumbnail to avoid decoding full 4K images on task cards. */
  thumbnailDataUrl: string
  /** Original width. */
  width?: number
  /** Original height. */
  height?: number
  /** Thumbnail generation parameter version. */
  thumbnailVersion?: number
}

// ===== API response =====

export interface ImageResponseItem {
  b64_json?: string
  url?: string
  revised_prompt?: string
  size?: string
  quality?: string
  output_format?: string
  output_compression?: number
  moderation?: string
}

export interface ImageApiResponse {
  data: ImageResponseItem[]
  size?: string
  quality?: string
  output_format?: string
  output_compression?: number
  moderation?: string
  n?: number
}

export interface ResponsesInputContentItem {
  type?: string
  text?: string
  image_url?: string
  file_id?: string
  file_url?: string
  file_data?: string
  filename?: string
  detail?: string
}

export interface ResponsesOutputItem {
  id?: string
  type?: string
  status?: string
  action?: string | Record<string, unknown>
  /** function_call: unique call id for sending back function_call_output */
  call_id?: string
  /** function_call: function name */
  name?: string
  /** function_call: JSON-encoded arguments string */
  arguments?: string
  /** function_call_output: JSON/text string or Responses input content */
  output?: string | ResponsesInputContentItem[]
  annotations?: Array<{
    type?: string
    start_index?: number
    end_index?: number
    url?: string
    title?: string
  }>
  content?: Array<{
    type?: string
    text?: string
    refusal?: string
    annotations?: Array<{
      type?: string
      start_index?: number
      end_index?: number
      url?: string
      title?: string
    }>
  }>
  result?: string | null | {
    b64_json?: string
    base64?: string
    image?: string
    data?: string
  }
  size?: string
  quality?: string
  output_format?: string
  output_compression?: number
  moderation?: string
  revised_prompt?: string
}

export interface ResponsesApiResponse {
  id?: string
  output?: ResponsesOutputItem[]
  tools?: Array<{
    type?: string
    size?: string
    quality?: string
    output_format?: string
    output_compression?: number
    moderation?: string
    n?: number
  }>
}

export interface FalImageFile {
  url?: string
  content_type?: string
  file_name?: string
  width?: number
  height?: number
  b64_json?: string
  base64?: string
  data?: string
}

export interface FalApiResponse {
  grounding_metadata?: unknown[]
  images?: FalImageFile[]
  image?: FalImageFile | string
  url?: string
  seed?: number
}

// ===== Exported data =====

/** ZIP manifest.json format. */
export interface ExportData {
  version: number
  exportedAt: string
  backupPart?: {
    id: string
    index: number
    total: number
  }
  settings?: Omit<AppSettings, 'customProviders'> & { customProviders?: CustomProviderDefinition[] }
  tasks?: TaskRecord[]
  favoriteCollections?: FavoriteCollection[]
  defaultFavoriteCollectionId?: string | null
  agentConversations?: AgentConversation[]
  /** Map image IDs to image details. */
  imageFiles?: Record<string, {
    path: string
    createdAt?: number
    source?: 'upload' | 'generated' | 'mask'
    width?: number
    height?: number
    /** Original URL for an image added by link. */
    sourceUrl?: string
  }>
  /** Map image IDs to thumbnail details. */
  thumbnailFiles?: Record<string, {
    path: string
    width?: number
    height?: number
    thumbnailVersion?: number
  }>
}

// ===== Skill (desktop only) =====

/** Matches SkillTarget in src-tauri/src/cli/skill.rs: ~/.claude/skills or ~/.agents/skills. */
export type SkillTarget = 'claude' | 'agents'
/** Matches Rust State: home folder unavailable, absent, installed, differs from the bundled version, or occupied by another skill. */
export type SkillState = 'notFound' | 'absent' | 'added' | 'outdated' | 'invalid'

export interface SkillInfo {
  /** Skill folder bundled in the installer. */
  skillDir: string
  /** path points to the installed skill folder. */
  skills: { id: SkillTarget; path: string; state: SkillState }[]
}
