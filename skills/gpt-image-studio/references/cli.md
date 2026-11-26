# GPT Image Studio CLI reference

Run `gpt-image-studio` from a new terminal if you selected **Add gpt-image-studio to PATH** during installation. Otherwise use the executable's full path. The default is `%LOCALAPPDATA%\GPT Image Studio\bin\gpt-image-studio.exe`.

Run `--help` for usage or `--version` for the version. All other commands need the desktop app open.

## parameters

```text
gpt-image-studio parameters [--profile <profile-id>] [--model <model-id>] [--all]
                            [--format <format>] [--with-images] [--json]
```

Read the same options as the Gallery parameter panel. The default uses the active profile and selected model. Use `--profile` for another profile and `--model` to select a model in it. Use `--all` without `--profile` or `--model` to list every profile and model.

By default, the query assumes no reference images and the saved output format. To examine editing, add `--with-images`. To see options for another format, add `--format <format>`. You can combine the two. The query leaves settings untouched.

Each JSON result in `profiles[].models[]` includes the following fields.

- `model` and `size_mode` identify the model and how to set dimensions. See [image parameters](settings.md#image-parameters-params).
- `parameters` contains descriptors by parameter name. `value` is the saved value adjusted to the queried model and format. For example, an unsupported saved SVG setting may appear as PNG. `visible` and `enabled` indicate whether the control appears and can be changed. `disabled_reason` explains why it is disabled.
- Enum `options` contain `value`, `label`, `enabled`, and an optional `disabled_reason`. Numeric options have `min` and `max`. `nullable` shows whether `null` is accepted, and `hint` gives input guidance. `size.options` lists common sizes while still allowing custom dimensions.
- `reference_images.max` is the reference limit. `mask` describes mask availability in the app. The CLI has no mask upload option.

This ByteDance Seedream 5.5 profile offers three resolution tiers and supports one to ten images. Its current values are 2K and one image.

```json
{
  "model": "doubao-seedream-5-5-261028",
  "size_mode": "seedream",
  "parameters": {
    "resolution": {
      "type": "enum",
      "value": "2K",
      "visible": true,
      "enabled": true,
      "options": [
        { "value": "1K", "label": "1K", "enabled": true },
        { "value": "1.5K", "label": "1.5K", "enabled": true },
        { "value": "2K", "label": "2K", "enabled": true }
      ]
    },
    "n": {
      "type": "integer",
      "value": 1,
      "visible": true,
      "enabled": true,
      "min": 1,
      "max": 10
    }
  }
}
```

## generate

```text
gpt-image-studio generate <prompt> [--prompt <prompt>]... [--image <image>]... [--size <dimensions>]
                          [--aspect-ratio <ratio>] [--resolution <tier>]
                          [--quality <quality>] [--complexity auto|low|medium|high] [-n <count>]
                          [--format png|jpeg|webp|svg|gif] [--frames <2-16>] [--frame-duration <20-2000>]
                          [--compression <0-100>] [--moderation auto|low] [--transparent] [--output <folder>] [--json]
```

Run `parameters --json` to find the allowed choices. For other generation parameters, see [settings](settings.md) and use `settings set params.<key> <value>`.

| Argument | Meaning |
|---|---|
| `<prompt>` | Prompt text. Words can be entered without quotes. |
| `--prompt` | Add another prompt. Repeat to submit a batch. Tasks can succeed or fail independently. |
| `--image` | Add a local PNG, JPEG, WebP, or GIF, or a history image ID. Relative paths use the working directory. The model sets the reference limit. If exceeded, the command creates no task. |
| `--size` | Set dimensions such as `1536x1024` or `auto`. The built-in Seedream mode also accepts a resolution tier. Use the next two flags for custom ratio and resolution modes. |
| `--aspect-ratio`, `--resolution` | Choose a ratio and tier from the profile's options, such as `16:9` and `2K`. Use separately from `--size`. |
| `--quality` | Select a supported value from `parameters.quality.options`. |
| `--complexity` | Set the level of planning before rendering. See `parameters.complexity` for support. |
| `-n` | Set images per task. |
| `--format`, `--compression` | Set the output format and compression. See `parameters.output_format` and `parameters.output_compression`. |
| `--frames`, `--frame-duration` | Set GIF frame count and milliseconds per frame. Defaults to 9 frames and 200 ms. |
| `--moderation` | Use `auto` or `low`. |
| `--transparent` | Request a transparent background. JPEG is unsupported. SVG and GIF also require a `$params.background` mapping when using a custom provider. |
| `--output` | Copy images to this folder, creating it if needed. Names use `task-<task-id>` with suffixes such as `-01` and `-02` for multiple outputs. |

Omitted parameters use saved values. Supplied parameters are saved for future tasks. The app rejects new generations while it is submitting another batch.

```powershell
gpt-image-studio parameters --with-images --format jpeg --json
gpt-image-studio generate Replace the background with a beach --image "D:\Pictures\cat.png" --format jpeg
```

After submission the CLI prints task IDs to stderr. After completion it prints each result and image path. These are read-only paths into the app's data folder.

```json
{"tasks":[{"task_id":"…","status":"done","image_ids":["…"],"files":["…"],"failed_images":0}],"submitted":1,"requested":1,"files":["…"]}
```

- `status` is `done`, `error` with a message, or `deleted` if the task was removed before finishing.
- When `submitted` is lower than `requested`, batch submission stopped early.
- With `--output`, `copied` lists the new paths.
- Successful tasks include `outputs` with the same dimensions and failure fields as `history`.
- If all tasks fail, the command reports a failure.

## history

```text
gpt-image-studio history [<task-id>...] [--limit <count>] [--offset <count>] [--json]
```

Lists tasks newest first, with IDs, statuses, prompts, parameters, profiles, models, creation times, image IDs and paths, and errors. `--limit` accepts 1 to 50 and defaults to 10. `--offset` skips earlier entries in the list. If you give task IDs, the result ignores `--limit` and reports unknown IDs in `missing`.

`params` contains the requested parameters. `outputs` lists images and failures in order, with indices starting at 1.

```json
[{"index":1,"image_id":"…","width":1024,"height":1024,"aspect_ratio":"1:1","resolution":"1K"},{"index":2,"error":"Generation failed"}]
```

Success includes `image_id`, `width`, `height`, `aspect_ratio`, and `resolution`. A failed result has `error`. Width and height come from the saved file, and the app derives ratio and tier from them. If the file cannot be measured, all four dimension fields are `null`.

## result delete

```text
gpt-image-studio result delete <task-id> <result-index> [--json]
```

Deletes one image or failure from a finished task. Use `outputs[].index` from `history`. To remove the last result, delete the whole task in the app. Recheck indices after deleting a result.

If another task or conversation still uses the image, the file is kept. The JSON result contains `task_id` and `deleted_index`.

## image

```text
gpt-image-studio image <image-id-or-task-id> [--output <folder>] [--json]
```

Returns paths to the selected image or every image in a task. Add `--output` to keep a separate copy. JSON includes `image_ids` and `files`.

## settings

```text
gpt-image-studio settings [--json]
gpt-image-studio settings set <key> <value> [--json]
```

Reports preferences, generation parameters, the active profile, API profiles with keys omitted, custom providers, and the proxy. See [settings](settings.md).

Use a preference name such as `batchPromptConcurrency`, a parameter name prefixed with `params.`, or `proxy.mode` or `proxy.url`. For values, use `true` or `false`, numbers, JSON arrays such as `'["a","b"]'`, or literal text. To force a numeric-looking value to be a string, give a JSON string such as `'"123"'`.

## profile

```text
gpt-image-studio profile use <profile-id> [--json]
gpt-image-studio profile save <JSON> [--id <profile-id>] [--activate | --no-activate] [--json]
gpt-image-studio profile delete <profile-id> [--json]
```

`use` activates the profile and its selected model. `save` without `--id` creates a profile and activates it unless you give `--no-activate`. With `--id`, it updates only the given fields and makes it active with `--activate`. See [settings](settings.md#api-profiles-profiles) for the fields, including write-only `apiKey`.

Pass `-` for `<JSON>` to read from stdin. This is useful for long objects and values with quotes.

```powershell
'{"name":"My profile","baseUrl":"https://api.example.com/v1","apiKey":"…","model":"gpt-image-2"}' | gpt-image-studio profile save -
'{"selectedModel":"gpt-image-2"}' | gpt-image-studio profile save - --id "my-profile" --activate
```

Set `selectedModel` to an ID in the profile's model list.

## provider

```text
gpt-image-studio provider save <JSON> [--id <provider-id>] [--json]
gpt-image-studio provider delete <provider-id> [--json]
```

Pass a [custom provider manifest](custom-provider.md) as JSON or use `-` to read it from stdin. With `--id`, the manifest replaces the old definition. To edit one, get its existing definition from `custom_providers` in `settings --json`. After deletion, profiles using that provider switch to OpenAI-compatible.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Command failed or the app is unavailable |
| 2 | Invalid usage |

Errors are written to stderr. Ctrl+C and tool interruptions leave already-started tasks running in the app.
