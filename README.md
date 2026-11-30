<div align="center">

<img src="public/pwa-icon.svg" alt="GPT Image Studio" width="128" height="128">

# GPT Image Studio

[![GitHub stars](https://img.shields.io/github/stars/88lin/gpt-image-studio?style=flat-square&logo=github&logoColor=white&color=FFB300)](https://github.com/88lin/gpt-image-studio/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/88lin/gpt-image-studio?style=flat-square&logo=github&logoColor=white&color=60A5FA)](https://github.com/88lin/gpt-image-studio/network/members)
[![License](https://img.shields.io/badge/License-MIT-34D399?style=flat-square)](LICENSE)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-B73BFE?style=flat-square&logo=vite&logoColor=FFD62E)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

**Generate and edit images with GPT Image, Gemini (Nano Banana), Grok, and Seedream 5.5.**

Use the web app or Windows client with official provider APIs, OpenAI-compatible APIs, sub2api, fal.ai, or custom HTTP providers. Generate from text, annotate reference images on the sketch board, edit with masks, or iterate in an Agent conversation. The app stores images and task history locally.

[![Open on GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-Open%20app-3FB950?style=for-the-badge&logo=github&logoColor=white)](https://88lin.github.io/gpt-image-studio)
&nbsp;&nbsp;&nbsp;
[![Open on Vercel](https://img.shields.io/badge/Vercel-Open%20app-8B5CF6?style=for-the-badge&logo=vercel&logoColor=white)](https://gpt-image-2.88lin.eu.org/)

</div>

## Getting started

1. Open the web app or install the [Windows client](#desktop-client).
2. In **Settings → API Profiles**, select your provider and enter the API address, API key, and model as required by that provider.
3. In **Gallery**, write a prompt, optionally add a reference image, and select **Generate image**. Open a result to inspect its parameters, download it, or reuse it as a reference.

![Gallery with sample image results, search and filters, and the generation composer](docs/screenshots/gallery.jpg)

The screenshots show the web app with sample images and a demo API profile.

> [!TIP]
> The hosted web apps use HTTPS. For an HTTP API on your machine or local network, use the Windows client, run the app locally, or route requests through the same-origin `/api-proxy/` provided by Docker or the development server.

## Changes from GPT Image Playground

This project builds on [GPT Image Playground](https://github.com/CookSleep/gpt_image_playground). It adds a searchable Prompt Library with 947 templates from the following sources.

- [Houshifang’s collection](https://github.com/houshifang/image) supplies 145 templates for apps, posters, illustrations, and original characters.
- [prompts.kkkm.cn](https://prompts.kkkm.cn/) supplies 251 Chinese-language prompts.
- The GPT-Image-2 showcase from [EvoLinkAI](https://github.com/EvoLinkAI/awesome-gpt-image-2-prompts) and OpenNana supplies 284 examples.
- Community collections from ZeroLu, freestylefly, wuyoscar, YouMind-OpenLab, and others supply 267 templates.

The fork also removes the upstream sponsorship popup and clears input focus when opening or closing dialogs to prevent the mobile keyboard from lingering.

## Sponsors

For sponsorship inquiries, [contact bytevian@qq.com](mailto:bytevian@qq.com).

<table>
<tr>
<td width="180" align="center" valign="middle">
  <a href="https://agentrouter.org/register?aff=G5Sl"><img src="https://raw.githubusercontent.com/88lin/picx-images-hosting/master/90C5FAD072EA247822CB88BB32512A41.webp" alt="Agent Router" width="150"></a>
</td>
<td valign="middle"><b><a href="https://agentrouter.org/register?aff=G5Sl">Agent Router</a></b> is a free, public-service API platform for models including Claude Opus 5.5, GPT-6 Astra, GPT-6.1 Sol, and DeepSeek V4 Flash. It advertises direct access from mainland China, GitHub and LinuxDo sign-in, $175 in signup credit, $25 for daily check-ins, and $50 for signing up by invitation.</td>
</tr>
<tr>
<td width="180" align="center" valign="middle">
  <a href="https://www.sheapi.top/sign-up?aff=MvcR"><img src="https://raw.githubusercontent.com/88lin/picx-images-hosting/master/ScreenShot_2026-08-06_174058_726.webp" alt="SheApi" width="150"></a>
</td>
<td valign="middle"><b><a href="https://www.sheapi.top/sign-up?aff=MvcR">SheApi</a></b> is an API relay for models including GPT-6 Astra, Kimi K3, Grok 4.7, GLM 5.3, and DeepSeek V4.1 Flash. It advertises a Codex billing multiplier as low as 0.06, GPT-Image-2 generation at 0.04 per image, $1 in trial credit for signups by invitation, and free quota through daily check-ins.</td>
</tr>
</table>

## Core features

### Image generation and editing

- **Reference images and masks.** Paste an image, drag it in, or add it by URL. Image limits depend on the model and provider. Extra images remain in the input when you switch models and appear dimmed. Hover or press and hold to see why, then remove them or switch models before submitting. Scroll the reference area when it fills up. On mobile, start dragging horizontally to reorder images. SVGs and GIFs are converted to PNG for use as references, using the first frame of a GIF.
- **Mask editor.** The app prepares masks to meet API resolution requirements. When the model or output format does not support masks, **Edit image** opens the sketch board. A masked reference is dimmed. Hover or press and hold for details, or select **Remove mask** in the preview to edit it again.
- **Sketch board.** Draw on a blank canvas or reference image with a brush, text, shapes, and a pixel eraser. Zoom and pan in the sketch board or mask editor with Alt or Ctrl + scroll, Alt + drag, or a two-finger gesture. The OpenAI Images API with GPT Image 2.5 or 2.6 and fal.ai with GPT Image 2.6 can send annotations as a separate layer. Agent, mask editing, and other models save a flattened image.
- **Image comments.** Add a comment at a point on the sketch board and insert it into the prompt using the image mention picker. The request includes the position, such as `(X=52%, Y=41%)`. Reusing a task can restore the comments.
- **Complexity.** Choose `auto`, `low`, `medium`, or `high` under **More** for GPT Image 2.6 or later. The control explains why it is unavailable for unsupported models or modes.
- **Animated GIFs.** In Gallery, choose 2–16 frames (default 9) and a frame duration of 20–2,000 ms (default 200). Reference images are supported. Masks are unavailable for GIFs.
- **SVG.** In Gallery, a text model writes the SVG and can produce a transparent background. OpenAI supports text prompts and reference images. fal.ai supports text prompts and returns one SVG per request. Set the SVG writing model in **Settings → API Profiles**. SVG reasoning effort is unavailable for fal.ai.
- **Provider support.** OpenAI-compatible endpoints, including Codex CLI compatibility mode, expose features according to the endpoint’s capabilities. fal.ai supports complexity, GIFs, and SVG generation from text. For a custom provider, map the relevant `$params` variables in the request template.
- **Batch generation and iteration.** Generate multiple images in a single task, then turn any result into a reference for another pass. Enable **Submit multiple prompts** under **Settings → General** to show the **Batch** option. Separate prompts with two blank lines to share references and parameters across a batch. Run them in a queue or concurrently (default concurrency limit 10), watch progress, or stop the batch.
- **Streaming previews.** The Images API and Responses API can stream partial images during generation, which can help keep the connection active.
- **Transparent backgrounds.** Available in Gallery for PNG, WebP, SVG, and GIF. Choose API-native transparency or local background removal per API profile. API-native transparency requires support from the endpoint and model. If the provider rejects it, the app offers local processing. Local processing asks the model for a solid green or magenta background and removes that color in the browser. It works best for icons, stickers, and isolated subjects. Fine hair, translucent or reflective material, and colors close to the background can leave artifacts. SVG and GIF use API-native transparency. Custom providers must map `$params.background` in both generation and editing requests.

### Prompt Library

Browse 947 templates for product images, posters, covers, photography, and visual concepts. Search by title, description, source, or tag. Preview the example and customize the available fields before inserting the prompt. The library offers English prompts and the original Chinese versions. If a GitHub-hosted example fails to load through the CDN, the library tries the original image URL.

![Prompt Library with a sample image, editable fields, and an English prompt preview](docs/screenshots/prompt-library.jpg)

### Agent conversations

- **Multi-turn editing.** Agent uses the Responses API to keep track of the conversation and call image tools when needed. Type `@` to mention a reference image or an earlier result. Agent can also identify images from context.
- **Related images in one turn.** The `generate_image_batch` tool creates related images concurrently. The `continue_generation` tool starts another round when later images depend on earlier results.
- **Branching.** Edit and resend a message or regenerate a turn to create a branch. Image references resolve within the current branch.
- **Gallery integration.** Agent results appear in Gallery. Deleting a conversation keeps its Gallery tasks by default. Deleting a Gallery task removes its image references from the conversation.
- **Optional web search.** Enable `web_search` to let Agent search when needed and include source links.

![Agent conversation showing two design directions and their image results](docs/screenshots/agent.jpg)

### Task details and local history

- **Size controls and actual results.** Choose an aspect ratio, resolution tier, or exact dimensions where the model supports them. Custom providers can offer different values per model. Task details compare requested settings with actual image dimensions, aspect ratio, and resolution tier, and show quality, elapsed time, and the provider’s revised prompt when available.
- **Gallery and downloads.** Search and filter saved tasks, open full-screen previews, and download individual images or batches. In a task with multiple results, remove individual images or failed entries. Swipe between images in the preview or press and hold on mobile for image actions.
- **Collections.** Add a task to multiple collections, search and filter within a collection, and download a collection as a ZIP. Reorder or rename collections and choose a default. Tasks created from an open collection are added to it automatically.
- **Retries and selection.** Retry as a new task or replace the original, including successful tasks. Replacing preserves the creation time and collection membership and recalculates elapsed time. On desktop, drag a selection box or use Ctrl/⌘ to select multiple tasks. On mobile, swipe sideways to select.
- **Local storage and backups.** The web app uses IndexedDB and the client uses the local data directory. The app deduplicates and compresses stored data and can export a ZIP backup.

![Task details showing a sample image, its prompt, and image parameters](docs/screenshots/task-details.jpg)

<details>
<summary>Mobile Gallery</summary>

<img src="docs/screenshots/mobile-gallery.jpg" alt="Gallery on a narrow screen with sample images and the prompt composer" width="390">

</details>

### API profiles, providers, and preferences

- **Multiple profiles and models.** Save and quickly switch between API profiles. Duplicate the current profile or drag profiles and providers into order. Enter comma-separated model IDs, such as `gpt-image-2.6-sunburst, gpt-image-2`, and switch models in the composer. The last selection is remembered per profile. Presets, URL parameters, and imports and exports support the same list syntax.
- **Model picker.** Search by model, profile, or provider. Enable **Show in model picker** in **Settings → API Profiles** to switch directly to that profile’s models from the composer.
- **Built-in providers.** Use OpenAI-compatible Images or Responses APIs, Google, xAI, ByteDance, asynchronous sub2api, or the fal.ai queue. Import a custom HTTP provider from JSON for synchronous or asynchronous APIs. Gemini, Grok, and Seedream 5.5 can use their official endpoints, compatible Images endpoints, or fal.ai. Adding a reference image selects the editing endpoint where supported. Find model IDs for [Gemini (Nano Banana)](https://fal.ai/explore/search?q=nano-banana), [Grok](https://fal.ai/explore/search?q=grok-imagine-image), and [Seedream](https://fal.ai/explore/search?q=seedream) on fal.ai.
- **Google Search and Image Search.** Supported Gemini models can use web and image search. Task details show sources and search suggestions.
- **Separate Agent profiles.** Agent can use native image generation through the Responses API, or a hybrid setup that routes image generation to a separate profile when the text model lacks the native `image_generation` tool.
- **API proxy.** Configure a custom proxy for an OpenAI-compatible endpoint or fal.ai. OpenAI-compatible requests can also use the same-origin `/api-proxy/` in Docker or local development to avoid browser CORS restrictions.
- **Codex CLI compatibility.** The app sends parameters supported by the Codex CLI endpoint and splits multi-image requests into concurrent single-image requests. Responses API requests and Images API requests in Codex CLI mode add an instruction to preserve the prompt by default. The app can suggest compatibility settings when an endpoint unexpectedly rewrites prompts or omits standard parameters.
- **Appearance and preferences.** Choose system, light, or dark appearance and set UI and monospace fonts. Configure when to clear or restore the composer, whether to reuse a task’s API profile, retry behavior, prompt preservation, extra image prompt instructions, system notifications, update checks, and the privacy mode shortcut.
- **Updates and local AI tools.** The app can check for new versions at startup and show release notes. The Windows client can download and install updates and exposes a CLI and a skill for local AI tools. See the [Windows client instructions](#desktop-client).

## Deployment and local development

Install the Windows client or deploy the web app to Vercel, GitHub Pages, Cloudflare Workers, Docker, or a static file server. To give users a ready-made API profile, set `VITE_DEFAULT_API_URL` at build time. Presets can also include custom provider definitions. Users typically supply their own API keys. See [Preset configuration](#preset-config) and [Environment variables](#env-vars).

GitHub Actions handles desktop releases and deployments to Vercel, GitHub Pages, and Docker. To turn off an unused workflow, select it in **Actions** and choose **Disable workflow**.

<a id="desktop-client"></a>
<details>
<summary><strong>Windows desktop client</strong></summary>

The client stores data locally and can connect directly to provider or relay APIs without browser storage quotas or CORS restrictions.

**Install**

- When a Windows installer is available, download the asset ending in `_x64-setup.exe` from [Releases](https://github.com/88lin/gpt-image-studio/releases/latest).
- The installer is unsigned. For an installer you obtained from this repository, use **More info → Run anyway** if SmartScreen prompts you.
- Choose a writable installation folder, such as `D:\Apps\GPT Image Studio`. A protected directory such as `C:\Program Files` can prevent the app from saving data.
- Data is stored in `<install directory>\data` by default. Change the location in **Settings → Data Management**.

**Connect local AI tools**

Claude Code, Codex, and other local AI tools can use the `gpt-image-studio` CLI to generate and edit images, read task history, and read or update settings. API keys are write-only. The command, communication pipe, and bundled skill use names distinct from the upstream client, so both apps can coexist. See the [CLI reference](skills/gpt-image-studio/references/cli.md) for parameter queries, per-image dimensions, and result deletion.

- Repeat `generate --image` for multiple references. The client validates the active model’s limit before creating a task.
- Select **Add to PATH** during installation and keep the client open when calling the CLI. Run `gpt-image-studio --help` for usage.
- Install the bundled skill in **Settings → Skill**. The client updates installed copies of the skill at startup.

**Build from source**

Install Node.js and npm (the release workflow uses Node.js 24), Rust, Microsoft C++ Build Tools, and Microsoft Edge WebView2. See the [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).

```bash
npm install
npm run tauri:dev
npm run tauri:build
```

- Desktop builds read `src-tauri/.env`. Override values in `src-tauri/.env.local`.
- `VITE_WEB_APP_URL` sets the web app URL used when copying import links. If it is unset, links use `gpt-image-studio://`.
- To sign update packages, set `TAURI_SIGNING_PRIVATE_KEY` to the private key contents or path and set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- For your own distribution, generate a key with `npx tauri signer generate` and update `plugins.updater.pubkey` and the update endpoints in [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json).
- Pushing a `v*` tag triggers the desktop release when signing secrets are configured. The web and Docker deployments follow the desktop release. If the workflow skips the desktop build because the key is unset, the tag triggers those deployments directly.

</details>

<details>
<summary><strong>Vercel</strong></summary>

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2F88lin%2Fgpt-image-studio&project-name=gpt-image-studio&repository-name=gpt-image-studio)

Use the button to import, build, and deploy the project. Add optional [environment variables](#env-vars) in **Settings → Environment Variables**, then redeploy. If the assigned `.vercel.app` address is unreachable from mainland China, add a custom domain in **Settings → Domains**.

[`vercel.json`](vercel.json) disables default Git deployments. To deploy updates from a fork:

1. In the Vercel project, go to **Settings → Git → Deploy Hooks**. Create a hook named `Release` for the `main` branch and copy the URL.
2. In the fork, go to **Settings → Secrets and variables → Actions**. Create the `VERCEL_DEPLOY_HOOK` secret with the hook URL.
3. Use **Sync fork** after an upstream release changes the version. To deploy the current `main` branch manually, select **Actions → Deploy to Vercel → Run workflow**.

</details>

<details>
<summary><strong>GitHub Pages</strong></summary>

1. In **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
2. If needed, add [environment variables](#env-vars) under **Settings → Secrets and variables → Actions**. Add `VITE_DEFAULT_API_URL` under **Secrets** and the other values under **Variables**.
3. Select **Actions → Deploy to GitHub Pages → Run workflow** for `main`. Use the same action for manual updates. **Sync fork** triggers a new deployment after an upstream release changes the version.

</details>

<details>
<summary><strong>Cloudflare Workers</strong></summary>

The Wrangler configuration deploys `dist/` as static assets. Set optional [environment variables](#env-vars) before building, for example in `.env.local`.

```bash
npx wrangler login
npm run deploy:cf
```

`deploy:cf` builds the app and then runs `wrangler deploy`.

</details>

<a id="docker-deployment"></a>
<details>
<summary><strong>Docker</strong></summary>

To run the published image, use Docker or Docker Compose.

```bash
docker run -d -p 8080:80 \
  -e DEFAULT_API_URL=https://api.openai.com/v1 \
  ghcr.io/88lin/gpt-image-studio:latest
```

For host networking, use `--network host` and set the listening port, for example with `-e PORT=28080`.

```yaml
services:
  gpt-image-studio:
    image: ghcr.io/88lin/gpt-image-studio:latest
    environment:
      - DEFAULT_API_URL=https://api.openai.com/v1
    ports:
      - "8080:80"
    restart: unless-stopped
```

If `DEFAULT_API_URL` points to a JSON file, mount that file into the container.

```bash
docker run -d -p 8080:80 \
  -v ./gpt-image-config.json:/config/gpt-image-config.json:ro \
  -e DEFAULT_API_URL=/config/gpt-image-config.json \
  ghcr.io/88lin/gpt-image-studio:latest
```

| Docker variable | Description |
|------|------|
| `ENABLE_API_PROXY=true` | Enables the same-origin Nginx proxy. Requests to `/api-proxy/{path}` are forwarded to `API_PROXY_URL`. |
| `API_PROXY_URL` | Full upstream API base URL, including any required version prefix such as `/v1`. |
| `LOCK_API_PROXY=true` | Forces the proxy on and prevents users from disabling it. Requires `ENABLE_API_PROXY=true`. |
| `HOST` / `PORT` | Nginx listen address and port. Defaults to `0.0.0.0:80`. |

> Anyone who can reach an enabled proxy can send requests through it to the upstream API. Use it on a private network or restrict access, for example with an IP allowlist.

If Nginx, Caddy, or another gateway sits in front of the container, configure timeouts there as well. See [Troubleshooting](#faq). Containers still accept the legacy `API_URL` setting alongside the newer `DEFAULT_API_URL` and `API_PROXY_URL` variables.

**Keep the upstream API address on the server**

Enable and lock the proxy. For an OpenAI-compatible API, leave `DEFAULT_API_URL` blank or use a placeholder such as `https://proxy`. For a synchronous custom provider, leave `baseUrl` blank and set `apiProxy: true` in the preset JSON.

```bash
docker run -d -p 8080:80 \
  -e DEFAULT_API_URL= \
  -e API_PROXY_URL=https://real-api.example.com/v1 \
  -e ENABLE_API_PROXY=true \
  -e LOCK_API_PROXY=true \
  ghcr.io/88lin/gpt-image-studio:latest
```

To update a deployment that uses `latest`, pull the image and restart the container, for example with `docker compose pull && docker compose up -d`. You can also build and serve the static files directly.

</details>

<details>
<summary><strong>Local development and static builds</strong></summary>

Install Node.js and npm. The GitHub Pages workflow uses Node.js 24.

Optionally set a [preset API address](#preset-config) in `.env.local` at the project root.

```dotenv
VITE_DEFAULT_API_URL=https://api.openai.com/v1
```

```bash
npm install
npm run dev
```

If the provider blocks browser requests through CORS, copy the development proxy example.

```bash
cp dev-proxy.config.example.json dev-proxy.config.json
```

Set `target` to the full API base URL, including the API version prefix when required, such as `https://api.example.com/v1`. Restart Vite and enable **API proxy** in **Settings → API Profiles**. During local development, requests to `http://localhost:5173/api-proxy/...` are forwarded to the configured target.

To reproduce image URL CORS failures or unexpected response formats with a local test endpoint, run `npm run mock:api`. See the [local mock API guide (Chinese)](docs/mock-image-api.md).

```bash
npm run build
```

Deploy the files in `dist/` to a static file server such as Nginx or Netlify.

</details>

<a id="env-vars"></a>
## Environment variables

Set `VITE_*` variables before building. Docker reads the equivalent names without the `VITE_` prefix when the container starts. See the deployment sections for variables specific to Docker and the Windows client.

| Build-time variable | Docker variable | Description |
|------|------|------|
| `VITE_DEFAULT_API_URL` | `DEFAULT_API_URL` | See [Preset configuration](#preset-config). |
| `VITE_LOCK_PRESET_CONFIG_PARAMS=true` | `LOCK_PRESET_CONFIG_PARAMS=true` | Locks preset parameters except API keys and prevents editing custom providers supplied by a preset. To delete a provider used by a locked profile, remove the reference first. |
| `VITE_PREVENT_PRESET_CONFIG_DELETION=true` | `PREVENT_PRESET_CONFIG_DELETION=true` | Prevents deletion of presets and their bundled custom providers while allowing edits. Regular profiles are unaffected. |
| `VITE_SHOW_PRESET_CONFIG_ONLY=true` | `SHOW_PRESET_CONFIG_ONLY=true` | Shows only current presets. Users cannot create, duplicate, delete, or reorder profiles, switch providers, or manage custom providers. API keys remain editable. Other parameters are editable unless locked. |
| `VITE_SHOW_CONFIG_CHANGE_DIALOG=false` | `SHOW_CONFIG_CHANGE_DIALOG=false` | Imports configuration links without the confirmation dialog. The dialog is enabled by default and is skipped when the configuration already matches. |
| `VITE_DEFAULT_UI_FONT` | `DEFAULT_UI_FONT` | UI font. Use `builtin` (default), `system`, or the name of a locally installed font. |
| `VITE_DEFAULT_MONO_FONT` | `DEFAULT_MONO_FONT` | Monospace font. Accepts the same values as `VITE_DEFAULT_UI_FONT`. |
| `VITE_BUILTIN_FONT_SOURCE` | `BUILTIN_FONT_SOURCE` | Load built-in fonts from `cdn` (default) or `local` files in [`fonts/`](fonts). |

The legacy `VITE_SHOW_DEFAULT_CONFIG_ONLY` and `SHOW_DEFAULT_CONFIG_ONLY` names are aliases for the corresponding `SHOW_PRESET_CONFIG_ONLY` variables.

<a id="preset-config"></a>
## Preset configuration

`VITE_DEFAULT_API_URL` accepts a URL, a URL with query parameters, or a source for a full JSON configuration.

**API URL**

```dotenv
VITE_DEFAULT_API_URL=https://api.openai.com/v1
```

This creates a single OpenAI-compatible profile with the ID `default-openai` and the app defaults for model, timeout, and other settings. An address ending in `/` is used as-is, with paths appended directly. When switching to JSON or an import link later, reuse `default-openai` to update that profile.

**API URL with query parameters**

```dotenv
VITE_DEFAULT_API_URL=https://api.openai.com/v1?model=gpt-image-2.6-sunburst&apiMode=images
```

Use the parameters listed in [Quick setup with URL parameters](#url-quick-fill), except `profileId`. Keep real API keys out of all deployment presets because the app embeds them in public client files.

**Full JSON configuration**

Use the JSON format below for multiple profiles, custom providers, or Agent presets. Reference a path relative to the project root, a remote HTTP or HTTPS URL ending in `.json`, or an import link containing `?settings=`. For Docker, mount a local configuration file and use its container path. A remote file must be reachable from the deployment server. It can be on a private network.

```dotenv
VITE_DEFAULT_API_URL=./gpt-image-config.example.json
VITE_DEFAULT_API_URL=https://example.com/gpt-image-config.json
VITE_DEFAULT_API_URL=https://app.example.com/?settings=%7B%22profiles%22%3A%5B...%5D%7D
```

To get an import link, create a profile in the app and copy its import link with **New API variables** disabled. The link includes the selected profile and any associated custom provider. Preset files are read during builds, development server startup, or container startup and embedded in the app.

**How redeployment affects presets**

- A deployment change to a field such as API address, model, or timeout overrides the local value once. Later user edits are preserved until that deployment value changes again.
- API keys are managed locally and survive redeployment.
- Users can reorder presets and delete presets or preset providers by default. Redeploying does not restore deleted entries. Use the restriction variables if you need to lock parameters or prevent deletion.
- When a preset is removed from the deployment, the app deletes the local profile if it was never edited and no task references it. Otherwise it keeps it as a regular profile.
- A bundled custom provider is removed when it has never been edited and no profile uses it.

<a id="preset-config-json"></a>
### JSON format

| Top-level field | Description |
|------|------|
| `profiles` | Array of preset API profiles. |
| `customProviders` | Optional array of [custom provider definitions](#custom-provider-config) for requests, task polling, and result extraction. |
| `agent` | Optional object selecting the Agent API mode and the text and image profiles. |

| Profile field | Required | Description |
|------|------|------|
| `id` | For targeted updates | Stable profile ID. |
| `name` | Yes | Display name. |
| `description` | No | Markdown text shown below the current profile. |
| `provider` | Yes | `"openai"`, `"google"`, `"xai"`, `"bytedance"`, `"sb2api-async"`, `"fal"`, or an ID from `customProviders`. |
| `baseUrl` | Yes | API base URL. May be empty for fal.ai. See the trailing slash rule below. |
| `apiKey` | No | Leave this out so users can enter their own keys. |
| `model` | Yes | Model ID or comma-separated IDs. The first is selected by default. |
| `imageGenerationModel` | No | Model used by the Responses API’s `image_generation` tool. Use an ID supported by the endpoint, such as `gpt-image-2.6-sunburst` or `gpt-image-2.6-flare`. Leave blank to use the endpoint default. |
| `apiMode` | No | `"images"` (default) or `"responses"`. |
| `svgModel` | No | SVG writing model. If empty, OpenAI-compatible Images mode uses `gpt-6.1-sol`. Responses mode leaves the choice to the endpoint, which can use its outer Responses model or its default SVG writer. fal.ai uses its endpoint default. |
| `svgReasoningEffort` | No | SVG reasoning effort. Accepts `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max`. Omit to use the writing model’s default. Unavailable for fal.ai. |
| `isDefault` | No | Set to `true` on at most one profile to select it on first use. Omit for a single profile. |
| `timeout` | No | Request timeout in seconds. Defaults to 600. |
| `apiProxy` | No | Use the deployment’s API proxy. Defaults to `false`. |
| `responseFormatB64Json` | No | Request Base64 image data. If omitted, the web app enables it for `x.ai`, `volces.com`, `bytepluses.com`, and their subdomains. It defaults to off for other web domains and in the client. An explicit Boolean overrides the domain rule. |
| `transparentBackgroundMethod` | No | `"api"` for provider-native transparency or `"local"` for background removal in the app. See defaults below. |

- **Profile IDs.** A preset or import link with a matching ID updates the existing profile. This includes the `profileId` query parameter and IDs in `settings` links. Standard share links created in the app omit the ID.
- **Base URLs.** Without a trailing slash, the app adds the provider’s version prefix when needed (`/v1` for OpenAI-compatible APIs, `/v1beta` for Google, and `/v3` for ByteDance). A trailing slash tells the app to use the address as-is.
- **Transparency defaults.** OpenAI-compatible, ByteDance, and fal.ai default to `"api"`. Google and xAI default to `"local"`. Custom providers default to `"api"` if both generation and editing map `$params.background`, and `"local"` otherwise.

### Example with one OpenAI-compatible profile

```json
{
  "profiles": [
    {
      "id": "my-openai",
      "name": "My OpenAI profile",
      "description": "Read the [API documentation](https://example.com/docs) before using this profile.",
      "provider": "openai",
      "baseUrl": "https://api.openai.com/v1",
      "model": "gpt-image-2.6-sunburst"
    }
  ]
}
```

### Example with OpenAI-compatible, sub2api, and fal.ai profiles

```json
{
  "profiles": [
    {
      "id": "openai-main",
      "name": "OpenAI",
      "provider": "openai",
      "baseUrl": "https://api.openai.com/v1",
      "model": "gpt-image-2.6-sunburst",
      "isDefault": true
    },
    {
      "id": "sub2api-profile",
      "name": "sub2api async",
      "provider": "sb2api-async",
      "baseUrl": "https://api.example.com/v1",
      "model": "gpt-image-2.6-sunburst"
    },
    {
      "id": "fal-profile",
      "name": "fal.ai",
      "provider": "fal",
      "baseUrl": "",
      "model": "openai/gpt-image-2"
    }
  ]
}
```

### Example with a preset Agent configuration

| `agent.apiConfigMode` | Behavior |
|------|------|
| `off` | Uses the current API profile. |
| `native` | The text model calls the Responses API’s `image_generation` tool. |
| `hybrid` | The text model calls a custom tool that delegates to an image model. Use this when the text model lacks a native image tool. |

```json
{
  "profiles": [
    {
      "id": "default-openai",
      "name": "Image profile",
      "provider": "openai",
      "baseUrl": "https://api.example.com/v1",
      "model": "image-model",
      "apiMode": "images",
      "isDefault": true
    },
    {
      "id": "default-openai-agent",
      "name": "Text profile",
      "provider": "openai",
      "baseUrl": "https://api.example.com/v1",
      "model": "text-model",
      "apiMode": "responses"
    }
  ],
  "agent": {
    "apiConfigMode": "hybrid",
    "textProfileId": "default-openai-agent",
    "imageProfileId": "default-openai"
  }
}
```

`textProfileId` and `imageProfileId` reference IDs in `profiles`. The text profile needs an OpenAI-compatible Responses API. The image profile can use any supported provider. The `agent` object and its three fields are optional and follow the same redeployment and locking rules as profile presets.

<a id="custom-provider-config"></a>
## Custom providers

Use a custom provider for a nonstandard image generation API, including synchronous and asynchronous endpoints.

- **In the app.** Open **Settings → API Profiles → Provider Type → Create custom provider**. Select **Copy configuration prompt**, give the prompt and the provider’s API documentation to an LLM, then copy the resulting JSON and select **Paste and import**.
- **For a deployment.** Use the [custom provider configuration prompt](docs/custom-provider-llm-prompt.md) with the provider’s API documentation to create JSON, or configure the provider in the app and copy the profile’s import link. Use the result as a [deployment preset](#preset-config).

Use `modelOverrides` to define different endpoints by model ID, with `*` wildcards. Endpoint paths can use the `{model}` placeholder. See the [complete schema and mapping guide](docs/custom-provider-llm-prompt.md).

**Example with an asynchronous provider**

```json
{
  "customProviders": [
    {
      "id": "custom-example-task",
      "name": "Example asynchronous provider",
      "submit": {
        "path": "images/generations",
        "method": "POST",
        "contentType": "json",
        "body": {
          "model": "$profile.model",
          "prompt": "$prompt",
          "size": "$params.size",
          "quality": "$params.quality",
          "output_format": "$params.output_format",
          "output_compression": "$params.output_compression",
          "n": "$params.n",
          "image_urls": "$inputImages.dataUrls"
        },
        "taskIdPath": "data.0.task_id"
      },
      "poll": {
        "path": "tasks/{task_id}",
        "method": "GET",
        "intervalSeconds": 5,
        "statusPath": "data.status",
        "successValues": ["completed"],
        "failureValues": ["failed", "cancelled"],
        "errorPath": "data.error.message",
        "result": {
          "imageUrlPaths": ["data.result.images.*.url.*"],
          "b64JsonPaths": []
        }
      }
    }
  ],
  "profiles": [
    {
      "id": "example-profile",
      "name": "Example asynchronous provider",
      "provider": "custom-example-task",
      "baseUrl": "https://api.example.com/v1",
      "model": "gpt-image-2.6-sunburst",
      "apiMode": "images"
    }
  ]
}
```

<a id="url-quick-fill"></a>
## Quick setup with URL parameters

Use URL query parameters to prefill an OpenAI-compatible profile for bookmarks and integrations. Sharing a URL with an API key also shares access to that key.

| Parameter | Description | Example |
|------|------|------|
| `apiUrl` | API base URL. | `?apiUrl=https://api.example.com/v1` |
| `apiKey` | API key. | `?apiKey=sk-xxxx` |
| `model` | Model ID or comma-separated list of selectable models. | `?model=gpt-image-2.6-sunburst,gpt-image-2` |
| `imageGenerationModel` | Responses API image tool model. Blank uses the endpoint default. | `?imageGenerationModel=gpt-image-2.6-sunburst` |
| `apiMode` | `images` (default) or `responses`. | `?apiMode=responses` |
| `profileName` | Display name. | `?profileName=My%20profile` |
| `reasoningEffort` | Responses API reasoning effort. | `?reasoningEffort=high` |
| `svgModel` | SVG writing model. See the [profile field reference](#preset-config-json) for defaults. | `?svgModel=gpt-6.1-sol` |
| `svgReasoningEffort` | Separate reasoning effort for the SVG writing model. Unavailable for fal.ai. | `?svgReasoningEffort=high` |
| `timeout` | Request timeout in seconds. | `?timeout=600` |
| `responseFormatB64Json` | Request Base64 image data. Blank uses the default. | `?responseFormatB64Json=false` |
| `codexCli` | Codex CLI compatibility mode. | `?codexCli=true` |
| `streamImages` | Enables or disables streaming. | `?streamImages=true` |
| `streamPartialImages` | Number of partial images to request. Requires streaming. | `?streamPartialImages=2` |
| `profileId` | Updates the profile with the matching ID. | `?profileId=my-service` |
| `transparentBackgroundMethod` | `api` for native transparency or `local` for local background removal. | `?transparentBackgroundMethod=local` |

Omitted parameters preserve existing values when updating a profile and use deployment or app defaults for new ones. Links copied from the app include explicit defaults and off states. Use an empty value for `reasoningEffort`, `svgModel`, `svgReasoningEffort`, or `responseFormatB64Json` to reset that field.

On Windows, copy a link that includes `apiUrl` or `settings` and return to the client to see the import prompt.

**New API integration examples**

```text
https://gpt-image-2.88lin.eu.org/?apiUrl={address}&apiKey={key}&model={model}
```

```text
https://88lin.github.io/gpt-image-studio?apiUrl={address}&apiKey={key}&model={model}
```

<a id="faq"></a>
## Troubleshooting

<details>
<summary><strong>Image generation fails after about a minute</strong></summary>

If short generations succeed and longer ones consistently fail with `504 Gateway Timeout` or a network error, check the gateways between the app and the provider. Nginx defaults to a 60-second interval between upstream reads. A nonstreaming generation may return no data during that interval. A provider’s relay can impose a similar limit. See [the Nginx proxy module documentation](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout) and [upstream issue #7](https://github.com/CookSleep/gpt_image_playground/issues/7).

1. For your own Nginx reverse proxy, increase the timeouts in the proxy location.

   ```nginx
   # Allow time for long image generations and API calls.
   proxy_connect_timeout 60s;
   proxy_send_timeout 600s;
   proxy_read_timeout 600s;
   send_timeout 600s;

   # Allow time for image uploads and large JSON request bodies.
   client_body_timeout 300s;
   client_header_timeout 60s;
   ```

2. The Docker image already sets long timeouts in [`deploy/nginx.conf`](deploy/nginx.conf). If you run another gateway in front of it, adjust that gateway too. Set each proxy’s timeout at least as high as the app’s request timeout where possible.
3. In **Settings → API Profiles**, enable **Streaming** and set **Preview images per request** to 2 or 3 if the endpoint and gateway support streaming. Partial output can keep the connection active. The app’s request timeout defaults to 600 seconds and controls how long it waits for the provider.
4. GitHub Pages, Vercel, and Cloudflare Workers serve static files in this project. The browser calls the API directly in these deployments. Check the provider or relay if the same failure occurs there.

</details>

> [!IMPORTANT]
> If you route the API itself through Cloudflare’s proxy, long upstream requests may hit its Proxy Read Timeout and return error 524. Direct browser requests to a separate API host are outside your site domain’s proxy. See [Cloudflare’s 524 documentation](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/).

<a id="announcements"></a>
## Announcement cards

[`public/announcements.json`](public/announcements.json) defines the announcement cards bundled with the app and displayed at startup. Add an object to the array and place any media in `public/announcements/`. Use an empty array (`[]`) to disable announcements in your deployment.

| Field | Description |
|------|------|
| `id` | Required unique ID. Read status is tracked by ID. Use a new ID to display the card again. |
| `title` | Required heading. |
| `content` | Required Markdown body. |
| `note` | Optional plain text below the body. |
| `when` | Optional display conditions. Omit to show the card unconditionally. |
| `action` | Optional primary button, such as `{ "label": "Download the client", "url": "https://..." }`. |
| `media` | Optional media at the top of the card, such as `{ "type": "html", "src": "announcements/example.html", "aspectRatio": "16/9" }`. The type can be `html` or `image`. |

`media.src` must be relative and must omit the leading slash. An HTML media file should reference external CSS and JavaScript in the same directory.

Every key in a `when` object must match. Use a literal for equality, an array to match any of its values, or an operator object with `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, or `in`. Combine conditions with `all`, `any`, and `not`. Invalid conditions hide the card and log a console message.

| Variable | Values |
|------|------|
| `platform` | `"web"` or `"client"`. |
| `os` | `"windows"`, `"macos"`, `"linux"`, `"android"`, `"ios"`, or `"other"`. |
| `language` | Browser language, such as `"en-US"`. |
| `version` | App version, such as `{ "gte": "0.8.0" }`. |
| `imageCount` | Number of successfully generated images in Gallery. |
| `taskCount` | Number of Gallery tasks. |
| `standalone` | Whether the web app is running as an installed PWA. |
| `now` | Current time. Use a timezone-aware ISO timestamp, such as `{ "lt": "2026-12-01T00:00:00+08:00" }`. |

```json
[
  { "id": "web-windows", "title": "Web app on Windows", "content": "The desktop client is also available.", "when": { "platform": "web", "os": "windows" } },
  { "id": "power-user", "title": "More than 100 images generated", "content": "Organize your results in collections.", "when": { "imageCount": { "gt": 100 } } }
]
```

## Font licenses

`VITE_BUILTIN_FONT_SOURCE` controls whether the bundled fonts load from a public CDN or from [`fonts/`](fonts). Read the full license texts in [`third-party-licenses/`](third-party-licenses) or in **Settings → About → Third-party licenses**.

| Font | Copyright holder | License | Project and license text |
|------|------|------|------|
| HarmonyOS Sans SC | Huawei Device Co., Ltd. | HarmonyOS Sans Fonts License Agreement | [Design resources](https://developer.huawei.com/consumer/cn/design/resource/) · [Upstream license](https://github.com/openharmony/resources/blob/master/LICENSE_Fonts) · [Bundled license](third-party-licenses/HarmonyOS-Sans-LICENSE.txt) |
| Maple Mono NF CN | The Maple Mono Project Authors | SIL Open Font License 1.1 | [Maple Mono](https://github.com/subframe7536/maple-font) · [Bundled license](third-party-licenses/MapleMono-LICENSE.txt) |

HarmonyOS Sans SC uses unmodified official TTF files in Regular, Medium, and Bold. Maple Mono NF CN uses the Regular weight from v7.9, converted to WOFF2 under the OFL with its names and glyphs preserved.

## Star history

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/88lin/gpt-image-studio/star-history/assets/my-star-history/star-history-dark.svg">
  <img alt="Star history" src="https://raw.githubusercontent.com/88lin/gpt-image-studio/star-history/assets/my-star-history/star-history-light.svg">
</picture>

## License

GPT Image Studio is distributed under the [MIT License](LICENSE).
