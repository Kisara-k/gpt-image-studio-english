export const DEFAULT_CUSTOM_PROVIDER_JSON = JSON.stringify({
  name: 'Custom provider',
  submit: {
    path: 'images/generations',
    method: 'POST',
    contentType: 'json',
    body: {
      model: '$profile.model',
      prompt: '$prompt',
      size: '$params.size',
      quality: '$params.quality',
      output_format: '$params.output_format',
      moderation: '$params.moderation',
      output_compression: '$params.output_compression',
      n: '$params.n',
      background: '$params.background',
    },
    result: {
      imageUrlPaths: ['data.*.url'],
      b64JsonPaths: ['data.*.b64_json'],
    },
  },
  editSubmit: {
    path: 'images/edits',
    method: 'POST',
    contentType: 'multipart',
    body: {
      model: '$profile.model',
      prompt: '$prompt',
      size: '$params.size',
      quality: '$params.quality',
      output_format: '$params.output_format',
      moderation: '$params.moderation',
      output_compression: '$params.output_compression',
      n: '$params.n',
      background: '$params.background',
    },
    files: [
      { field: 'image[]', source: 'inputImages', array: true },
      { field: 'mask', source: 'mask' },
    ],
    result: {
      imageUrlPaths: ['data.*.url'],
      b64JsonPaths: ['data.*.b64_json'],
    },
  },
}, null, 2)

/** Keep the manifest instructions copied for an LLM in sync with references/custom-provider.md in the bundled skill. */
export const CUSTOM_PROVIDER_MANIFEST_SPEC = `Fields for each element: id, name, imageSize, submit, editSubmit, poll, modelOverrides.
id is the provider's unique identifier. Reference it from profiles[].provider. Use a stable ID such as custom-example.
submit is required and describes text-to-image submission.
editSubmit describes requests with a reference image or mask. When omitted, submit is also used. If the same endpoint serves both, map reference image and mask parameters in submit.
poll is optional and queries asynchronous tasks. Omit it for synchronous endpoints.
modelOverrides sets endpoints and dimensions per model. Each entry has models (an array of model IDs, with * wildcards), submit, and optional editSubmit, poll, and imageSize.
- The first match wins. If none match, use the top-level configuration.
- A matching submit and editSubmit replace the top-level submit and editSubmit. If the override omits editSubmit, edits use that override's submit.
- When an override omits poll or imageSize, inherit that field from the top level.

imageSize determines how the user picks image dimensions. Define it at the top level or in a per-model override. When omitted, the existing model control is used. Pick aspect ratios and resolution tiers from the API documentation.
- {"mode":"pixels"} lets users choose or enter a width and height such as 1536x1024.
- {"mode":"aspect-ratio","ratios":["auto","1:1","16:9"],"resolutions":["1K","2K","4K"]} shows Aspect ratio and Resolution pickers. Both arrays must be nonempty. Their first items are the defaults.
- Selecting 16:9 and 2K sets $params.aspect_ratio to "16:9" and $params.resolution to "2K". Map these to the required request fields. For example, {"aspect_ratio":"$params.aspect_ratio","resolution":"$resolution.lower"} sends {"aspect_ratio":"16:9","resolution":"2k"}.
- Resolution tiers are stored in uppercase. After switching profiles, a value unavailable in the new profile resets to the first option. imageSize only controls size, so quality and other settings follow the model's usual rules.

submit/editSubmit fields
- path: Endpoint path without the leading slash or /v1/ prefix. Supports the {model} placeholder, as in images/generations or generateTask/{model}. Put task status paths such as tasks/{task_id} in poll.path.
- method: GET or POST. Defaults to POST.
- contentType: json or multipart.
- query: Optional object of URL parameters, such as {"async":"true"}.
- body: Request body template object.
- omitValues: Keys are template variables and values are arrays of values to omit. A match omits the field or array item referencing the variable. With body {"quality":"$params.quality"} and omitValues {"$params.quality":["auto"]}, choosing auto leaves quality unset and choosing high sends {"quality":"high"}.
- The skip rule applies to body and query within the same submit or editSubmit and works with JSON and multipart. The type and value must match, so the number 0 differs from the string "0". Fixed values in the template are preserved. When omitValues is absent, send the template as written.
- files: Array of multipart file fields. Use only when contentType=multipart.
- taskIdPath: JSON path to the task ID in the submission response. Omit for synchronous endpoints.
- result: Rules for extracting images from a synchronous response.

poll fields
- path: Endpoint path without the leading slash or /v1/ prefix. Supports {task_id}, {taskId}, and {model} placeholders, as in images/tasks/{task_id}, tasks/{task_id}, or statusTask/{model}.
- method: GET or POST. Defaults to GET.
- query: Optional polling URL parameters. Values support the {task_id}, {taskId}, and {model} placeholders.
- intervalSeconds: Polling interval in seconds.
- statusPath: JSON path to the status in the poll response.
- successValues: Array of successful status values.
- failureValues: Array of failed status values.
- errorPath: Optional JSON path to the failure message.
- result: Rules for extracting images after success.

result fields
- imageUrlPaths: Array of image URL paths. Use * for array elements, as in data.*.url or data.result.images.*.url.*.
- b64JsonPaths: Array of Base64 image paths. Use * for array elements, as in data.*.b64_json.
- JSON strings in paths are decoded automatically, as in data.resultJson.resultUrls.*.

Template variables for body and submission query
- $profile.model: Model ID from the API profile.
- $prompt: Current prompt.
- $mode: text-to-image without reference images, image-to-image with them.
- $params.aspect_ratio: Selected aspect ratio, such as "16:9" or "auto", for models or custom size controls that support ratios.
- $params.resolution: Selected resolution tier, such as "2K".
- $params.size: The model's normal size parameter. Pixel modes use values such as "1536x1024" or "auto". Models such as Gemini and Grok may use a ratio such as "16:9". Seedream 5.5 uses a tier such as "2K" or dimensions such as "2048x1152". Use $size.pixels when the endpoint requires width and height.
- $params.watermark: Seedream 5.5 watermark switch. Boolean, defaults to false.
- $params.google_search and $params.image_search: Boolean switches for Google Search and Image Search. Mapping them exposes the switches under Search for Gemini.
- $params.thinking_level: Gemini thinking level. Omitted by default. Mapping it exposes the control in the parameter panel.
- $resolution.upper and $resolution.lower: Uppercase and lowercase forms of the same resolution tier, such as "2K" and "2k". Use the casing required by the API.
- $size.pixels: Resolved request dimensions as WIDTHxHEIGHT. The template {"size":"$size.pixels"} sends {"size":"2048x1152"} for that size. If the request has only a tier or ratio, the unresolved size field is omitted. This variable also supports dimensions calculated from Seedream's fixed ratios. Other mapped parameters are still sent.
- $params.quality: Quality after model-specific processing, such as "auto" or "high". The app allows auto, low, or medium for Grok Imagine Image 2.0. It omits quality for Gemini, Seedream 5.5, and other Grok image models.
- $params.output_format, $params.output_compression, and $params.moderation: Selected output format, compression, and moderation level.
- $params.n: The requested number of images.
- $params.complexity, $params.frame_count, $params.frame_duration_ms, and $params.svg: Available with GPT Image 2.6 or later. Auto omits complexity. Frame parameters are sent only for GIF. svg is sent only for SVG as {"model":"SVG authoring model ID"}. If SVG reasoning is configured, it also includes "reasoning":{"effort":"reasoning effort"}.
- $params.background: GPT Image and Seedream 5.5 support auto, transparent, or opaque. Local background removal sends opaque.
- $inputImages.dataUrls: Array of reference image data URLs. Omitted when there are no references.
- $inputImages.base64: Array of Base64 reference image data without the data:image/png;base64, prefix. Omitted when there are no references.
- $inputImages.urls: Array of URLs for reference images added through + → Add image URLs. Omitted when there are no URLs. If this is the only reference mapping and a reference was sourced another way, submission fails.
- $mask.dataUrl: Mask data URL. Omitted when there is no mask.

Multipart file examples
- {"field":"image[]","source":"inputImages","array":true}
- {"field":"mask","source":"mask"}`

/** Keep this import example (customProviders and profiles) in sync with the same reference. */
export const CUSTOM_PROVIDER_EXAMPLES = `## Synchronous API example
{"customProviders":[{"id":"custom-example-sync","name":"Example synchronous provider","submit":{"path":"images/generations","method":"POST","contentType":"json","body":{"model":"$profile.model","prompt":"$prompt","size":"$params.size","quality":"$params.quality","output_format":"$params.output_format","moderation":"$params.moderation","output_compression":"$params.output_compression","n":"$params.n","background":"$params.background"},"result":{"imageUrlPaths":["data.*.url"],"b64JsonPaths":["data.*.b64_json"]}},"editSubmit":{"path":"images/edits","method":"POST","contentType":"multipart","body":{"model":"$profile.model","prompt":"$prompt","size":"$params.size","quality":"$params.quality","output_format":"$params.output_format","moderation":"$params.moderation","output_compression":"$params.output_compression","n":"$params.n","background":"$params.background"},"files":[{"field":"image[]","source":"inputImages","array":true},{"field":"mask","source":"mask"}],"result":{"imageUrlPaths":["data.*.url"],"b64JsonPaths":["data.*.b64_json"]}}}],"profiles":[{"id":"custom-example-sync-profile","name":"Example synchronous provider","provider":"custom-example-sync","baseUrl":"https://api.example.com/v1","model":"gpt-image-2.6-sunburst","apiMode":"images"}]}

## Asynchronous API example
{"customProviders":[{"id":"custom-example-async","name":"Example asynchronous provider","submit":{"path":"images/generations","method":"POST","contentType":"json","query":{"async":"true"},"body":{"model":"$profile.model","prompt":"$prompt","size":"$params.size","n":"$params.n","background":"$params.background"},"taskIdPath":"data"},"editSubmit":{"path":"images/edits","method":"POST","contentType":"multipart","query":{"async":"true"},"body":{"model":"$profile.model","prompt":"$prompt","size":"$params.size","n":"$params.n","background":"$params.background"},"files":[{"field":"image[]","source":"inputImages","array":true}],"taskIdPath":"data"},"poll":{"path":"images/tasks/{task_id}","method":"GET","intervalSeconds":5,"statusPath":"data.status","successValues":["SUCCESS"],"failureValues":["FAILURE"],"errorPath":"data.fail_reason","result":{"imageUrlPaths":["data.data.data.*.url"],"b64JsonPaths":["data.data.data.*.b64_json"]}}}],"profiles":[{"id":"custom-example-async-profile","name":"Example asynchronous provider","provider":"custom-example-async","baseUrl":"","model":"gpt-image-2.6-sunburst","apiMode":"images"}]}

## Unified task endpoint example
{"customProviders":[{"id":"custom-example-task","name":"Example task provider","submit":{"path":"images/generations","method":"POST","contentType":"json","body":{"model":"$profile.model","prompt":"$prompt","n":"$params.n","size":"$params.size","resolution":"2k","quality":"$params.quality","image_urls":"$inputImages.dataUrls"},"taskIdPath":"data.0.task_id"},"poll":{"path":"tasks/{task_id}","method":"GET","query":{"language":"zh"},"intervalSeconds":5,"statusPath":"data.status","successValues":["completed"],"failureValues":["failed","cancelled"],"errorPath":"data.error.message","result":{"imageUrlPaths":["data.result.images.*.url.*"],"b64JsonPaths":[]}}}],"profiles":[{"id":"custom-example-task-profile","name":"Example task provider","provider":"custom-example-task","baseUrl":"","model":"gpt-image-2.6-sunburst","apiMode":"images"}]}`

export const CUSTOM_PROVIDER_LLM_PROMPT = `# Role
Read the user's image generation API documentation and produce a custom provider configuration that GPT Image Studio can import.

# Workflow
1. Ask for a link to the API documentation or its full text.
2. Read the link when your environment supports it. Otherwise ask the user to paste the documentation.
3. Identify the submission and image-editing endpoints, async polling endpoint, status values, image paths, and allowed parameters.
4. Set the documented default model ID and API base URL in profiles. If the endpoint is not under /v1, end baseUrl with a slash, for example https://api.example.com/ with path=api/image-tasks. This prevents the app from appending /v1. If the documentation omits a default model, set model to "gpt-image-2.6-sunburst". If there is no documented base URL, set baseUrl to "" so the user can enter it after importing.
5. Return the JSON. The user supplies the API key after importing.

# Output structure
The JSON object has two top-level fields
- customProviders: Array of manifests that map providers' API endpoints and request and response fields.
- profiles: Array of connection profiles that reference those providers.

## customProviders elements (manifest)
${CUSTOM_PROVIDER_MANIFEST_SPEC}

## profiles elements
Each element has the following fields
- id: Unique profile ID. Generate one such as {provider-id}-profile.
- name: Display name for the profile.
- provider: The id of an element in customProviders.
- baseUrl: Full base URL from the documentation. For endpoints not under /v1, include a trailing slash, for example https://api.example.com/ with path=api/image-tasks. If no base URL is given, use "".
- model: The documented default model ID, or "gpt-image-2.6-sunburst" if no default is given.
- apiMode: Always "images".
- apiProxy: Optional. Set to true only for synchronous providers that use the deployment proxy to conceal its upstream address. Custom providers with taskIdPath or poll cannot use the proxy.
- transparentBackgroundMethod: Optional. Use "api" (default) for native API support or "local" for local background removal.
- isDefault: Use only when there are multiple profiles. Set it to true on exactly one default preset and omit it on all others. The app selects this profile on first import and redeploy without changing the user's ordering.

Deployment options
- LOCK_PRESET_CONFIG_PARAMS locks preset profile parameters except the API key and prevents editing a preset provider manifest. A locked preset profile prevents deletion of the provider it references. The provider can be removed once no locked preset references it.
- PREVENT_PRESET_CONFIG_DELETION prevents deleting preset profiles and providers.
- SHOW_PRESET_CONFIG_ONLY restricts the app to the deployment's preset profiles. It disables creating, duplicating, deleting, and reordering profiles, changing providers, and managing custom providers.
- The API key remains editable.

Omit apiKey from profiles. The user enters it after importing.

# Output requirements
- Return a single fenced json code block containing a JSON object and omit prose outside it.
- Include both top-level fields, customProviders and profiles.
- Omit API keys and Authorization headers.
- If the documentation shows a task_id response, configure both taskIdPath and poll.
- If result URLs are an array, include the element wildcard, for example data.result.images.*.url.*.
- If there are multiple profiles, set isDefault: true only on the default preset. Omit isDefault for a single profile.

${CUSTOM_PROVIDER_EXAMPLES}`
