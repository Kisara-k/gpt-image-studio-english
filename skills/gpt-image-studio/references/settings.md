# Settings reference

Run `settings --json` to read saved settings. When editing, supply only the fields you want to change.

## Image parameters (params)

These are the values shown below the Gallery prompt box. `generate` saves any parameters it receives. To edit one directly, run `settings set params.<key> <value>`.

Use `parameters --json` to read supported values, ranges, and disabled reasons for the current profile. Use `parameters --all --json` to compare profiles and models.

| Key | Meaning |
|---|---|
| `size` | Pixel dimensions such as `1536x1024`. The app adjusts dimensions to the model's limits. See `parameters.size.options` for available automatic sizes or tiers. |
| `aspect_ratio` | An aspect ratio from `parameters.aspect_ratio.options`, such as `auto` or `16:9`. |
| `resolution` | A resolution tier from `parameters.resolution.options`. Input is case-insensitive. |
| `google_search`, `image_search` | Search switches for compatible Google models or custom providers that map these fields. |
| `thinking_level` | Gemini thinking level. `auto` uses the model default. Other options depend on the model and provider. |
| `quality` | Quality option from `parameters.quality.options`. |
| `complexity` | Amount of planning before rendering. See `parameters.complexity` for support and options. |
| `output_format` | An output format from `parameters.output_format.options`. |
| `frame_count`, `frame_duration_ms` | GIF frames (2–16, default 9) and milliseconds per frame (20–2000, default 200). |
| `output_compression` | JPEG or WebP compression quality from 0 to 100. Use `null` to omit it. |
| `moderation` | `auto` or `low`. |
| `n` | Images per task. The active profile determines the maximum. |
| `background` | The background option for GPT Image or Seedream. See `parameters.background.options`. |
| `watermark` | Seedream watermark switch. Defaults to `false`. |
| `transparent_output` | Transparent background. Unavailable with JPEG, or with SVG and GIF when a custom provider has no `$params.background` mapping. |

Use the `size_mode` returned by `parameters` to choose how to set dimensions.

| `size_mode` | How to configure it |
|---|---|
| `pixels` | Set `size` to dimensions such as `1536x1024` or to `auto` if available. |
| `aspect-ratio` | Set `aspect_ratio` and `resolution` from the returned options. |
| `seedream` | Set a fixed `aspect_ratio` and `resolution` to calculate dimensions. Use `aspect_ratio: "auto"` to let the model pick the shape, or set `size` for exact dimensions. |

For a Seedream profile that offers `16:9` and `2K`, setting both gives fixed pixel dimensions. Setting `size: "2K"` lets the model choose the shape. Changing only `resolution` after setting a custom size returns to automatic aspect ratio. Use `size` separately from `aspect_ratio` and `resolution`.

## Preferences (settings)

Set individual preferences with `settings set <key> <value>`.

| Key | Meaning |
|---|---|
| `showBatchPrompt` | Show the Batch control in Gallery. |
| `batchPromptEnabled` | Split prompts separated by two blank lines into multiple tasks. |
| `batchPromptMode` | `queue` submits in order. `concurrent` submits in parallel. |
| `batchPromptConcurrencyLimited`, `batchPromptConcurrency` | Enable a concurrency limit and set the maximum. |
| `clearInputAfterSubmit` | Clear input after submission. |
| `persistInputOnRestart` | Restore the previous input on startup. |
| `enterSubmit` | Use Enter to submit when true, or Ctrl+Enter otherwise. |
| `reuseTaskApiProfileTemporarily` | Temporarily use a task's API profile when reusing its settings. |
| `saveTasksToActiveFavoriteCollection` | Save new and retried tasks to the current collection. Retried tasks keep their original collections. The collection overview and All view use the default collection. |
| `alwaysShowRetryButton` | Show Retry on successful tasks. |
| `retryMode` | `new` creates a new task, `overwriteFailed` replaces failures, and `overwriteAll` replaces any task. Replacing a successful task requires `alwaysShowRetryButton`. |
| `allowPromptRewrite` | Let the model revise prompts. |
| `imagePromptHints` | Add a generation prefix to Google requests and search guidance when search is enabled. Search tools remain available when the hints are off. |
| `referenceImageEditAction` | Default action for Edit image. Use `ask`, `sketch`, or `mask`. |
| `taskCompletionNotification` | Send notifications when tasks finish or fail. |
| `autoCheckUpdate` | Check for updates on startup. |
| `writeLogFile` | Save warnings and errors to a log file. |
| `saveLocationMode` | `ask` prompts for a location, and `default` saves to the default folder. |
| `zipDownloadRoutes` | Bulk download actions that use ZIP files. Values are `task-selection`, `favorite-collection-selection`, `image-context-menu-all`, `task-detail-all`, `task-detail-partial`, and `agent-round-all`. |
| `privacyModeShortcut` | Shortcut to toggle Privacy mode, such as `Ctrl+Shift+H`. An empty string disables it. |
| `colorMode` | `system`, `light`, or `dark`. |
| `uiFont`, `monoFont` | `default`, `builtin`, `system`, or `custom`. Set `uiFontName` or `monoFontName` for a custom font. |
| `providerOrder` | Provider IDs in the order shown in the provider selector. |
| `agentApiConfigMode` | `off` uses the current profile, `native` uses a dedicated Responses API profile, and `hybrid` uses separate text and image profiles. |
| `agentTextProfileId`, `agentImageProfileId` | Profile IDs for the Agent text and image models. |
| `agentWebSearch` | Allow web search in Agent. |
| `agentMaxToolRounds` | Maximum consecutive tool-call turns in Agent. |
| `agentMathFormattingPrompt` | Add math formatting instructions to Agent requests. |
| `agentScrollToBottomAfterSubmit` | Scroll to the bottom after sending an Agent message. |

## API profiles (profiles)

Run `profile save <JSON> --id <profile-id>` to edit a profile. Include only the fields you want to change.

| Field | Meaning |
|---|---|
| `name` | Display name. |
| `provider` | `openai` for an OpenAI-compatible endpoint, `google`, `xai`, `bytedance`, `sb2api-async`, `fal`, or a custom provider ID. Switching providers restores the URL and model previously saved for that provider. |
| `baseUrl` | API address, such as `https://api.openai.com/v1`. A trailing `/` appends endpoints directly without inserting `/v1`. |
| `apiKey` | Write-only API key. |
| `model` | Model IDs separated by `, `. |
| `selectedModel` | Model used for generation when the profile is active. Must appear in `model`. |
| `apiMode` | `images` for Images API or `responses` for Responses API. The Responses text model must support the `image_generation` tool. |
| `imageGenerationModel` | Image model used by Responses API's `image_generation` tool. Leave empty for the API default. |
| `svgModel` | SVG authoring model. If blank, Images API uses `gpt-6.1-sol` and Responses API chooses the outer Responses model or its default authoring model. |
| `svgReasoningEffort` | Reasoning effort for the SVG model. Use `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`. Omit to use the model default. |
| `reasoningEffort` | Responses API reasoning effort. Use `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`. |
| `timeout` | Request timeout in seconds. |
| `streamImages`, `streamPartialImages` | Streaming and preview images per request (0–3) for OpenAI-compatible endpoints. Responses API streams GIF status and final output without previews. |
| `responseFormatB64Json` | Request Base64 image data. The desktop default is off. On the web the default is on for `x.ai`, `volces.com`, `bytepluses.com` and their subdomains. An explicit setting persists when the URL changes. |
| `codexCli` | Codex CLI compatibility mode. |
| `apiProxy` | Use the deployment API proxy in the web app. |
| `transparentBackgroundMethod` | `api` requests native transparency, and `local` uses local background removal. |

Read-only profile fields include `id`, `apiKeySet`, `models`, `active`, `preset`, and `locked`.

## Network proxy (proxy)

`mode` is `system`, `none`, or `custom`. For a custom proxy, first run `settings set proxy.url <address>`, then `settings set proxy.mode custom`. An example address is `http://127.0.0.1:7890`.

## Custom providers (custom_providers)

Use `provider save` or `provider delete`. See [custom providers](custom-provider.md) for the manifest format.
