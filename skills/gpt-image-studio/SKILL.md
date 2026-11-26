---
name: gpt-image-studio
description: Use the GPT Image Studio CLI on this Windows PC to generate or edit images, look up past results, or read and change settings such as API profiles, models, providers, generation parameters, and the proxy.
---

# Generate images with GPT Image Studio

The CLI operates the running desktop app. It uses the active API profile, adds generated images to history, and applies settings changes immediately.

## Connect to the app

If you selected **Add gpt-image-studio to PATH** during installation, run `gpt-image-studio` from a new terminal. Otherwise use `%LOCALAPPDATA%\GPT Image Studio\bin\gpt-image-studio.exe` with the default installation location. See the [CLI reference](references/cli.md) for flags and JSON fields.

The app must be open for commands that use it. If it is closed, ask the user to open it before retrying.

## Generate and edit images

Run `parameters --json` to get the current options, ranges, and disabled reasons. Add `--with-images` when planning to send reference images and `--format <format>` when planning to change the output format. Choose parameters available for those inputs.

```powershell
gpt-image-studio generate An orange cat lying on a keyboard
gpt-image-studio generate Replace the background with a beach --image "D:\Pictures\cat.png" --size 1536x1024
gpt-image-studio generate --prompt "A forest in spring" --prompt "A forest in winter" -n 2
gpt-image-studio generate A quiet beach --aspect-ratio 16:9 --resolution 2K
```

- Run `generate` in the background and read its output after it finishes. Generation often takes several minutes.
- The CLI prints task IDs after submission and file paths after generation. Treat files in the app data folder as read-only. Add `--output <folder>` to copy them elsewhere.
- Repeating `--prompt` uses the app's batch submission settings. Wait for an active batch to finish before submitting another generation.
- Repeat `--image` to supply local file paths or image IDs from history. The model determines the reference limit. If the limit is exceeded, no task is created.
- Generation parameters provided on the command line are saved in the app. Restore the earlier values if the change was meant for one request.
- Compare profiles with `parameters --all --json`. To inspect a particular model, use `parameters --profile <profile-id> --model <model-id> --json`. Use `profile use <profile-id>` to activate a profile. To change its selected model, use `profile save` with `selectedModel`.
- Use `--aspect-ratio` and `--resolution` for profiles with separate ratio and tier controls. Use `--size` separately.
- Report authentication, quota, and moderation errors to the user.
- If the command is interrupted, started tasks continue in the app. Use `history <task-id>` to retrieve their results.

## View history

- `history` lists recent tasks in reverse chronological order with their IDs, prompts, parameters, image IDs, and paths. Pass task IDs to retrieve only those tasks.
- `params` contains the requested values. `outputs` gives one-based result indices and either actual image dimensions and inferred ratio and resolution, or an error. Unavailable dimensions are `null`.
- `image <image-id-or-task-id>` returns file paths.
- To delete a result at the user's request, look up its current index in `history`, then run `result delete <task-id> <result-index>`. The task must be finished and have at least one remaining result. Check indices again after a deletion.
- The user can copy task and image IDs from the task detail view.

## Read and change settings

Apply changes the user requested and describe what will change. Confirm before irreversible deletions. Use `parameters --json` for generation options and `settings --json` for saved settings. See the [settings reference](references/settings.md) for field meanings.

| Task | Command |
|---|---|
| Edit a setting, generation parameter, or proxy | `settings set <key> <value>` |
| Activate an API profile | `profile use <profile-id>` |
| Add or edit a profile, change its model, or set its API key | `profile save <JSON>`. Add `--id <profile-id>` to edit. |
| Delete a profile | `profile delete <profile-id>` |
| Set up a third-party image API | Use `provider save <JSON>`, then add a profile for it. See [custom providers](references/custom-provider.md). |
| Delete a custom provider | `provider delete <provider-id>` |

- API keys are write-only. Keep them out of replies.
- A locked preset only allows changes to its API key and selected model.
- Review the saved values returned by the app. It may normalize inputs.
- Use the app itself to clear data, import or export backups, or change the data folder.

## Handle CLI output

Use `--json` for structured results. The CLI escapes non-ASCII characters as `\uXXXX` so JSON stays readable across Windows code pages. For text output in Windows PowerShell 5.1, set `[Console]::OutputEncoding = [Text.Encoding]::UTF8` first so user content and file paths display correctly.

Exit code 0 means success. Exit code 1 means the command failed or the app was unavailable, and 2 means invalid usage. Errors are written to stderr.
