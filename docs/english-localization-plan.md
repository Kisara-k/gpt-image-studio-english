# GPT Image Studio English Localization Plan

This plan tracks English localization in GPT Image Studio from the v0.9.9 baseline at `899f55d`. The web app and Windows client share a React interface. Rust, the Windows installer, and the CLI have their own copy.

## Implemented

- [x] **English interface** (`92982b6`). The web and Windows apps use English for navigation, Settings, help, accessible names, confirmations, notifications, and app-generated API errors. The document language and date formatting are English. Existing Chinese image mentions, collection names, and saved configuration still work.
- [x] **Desktop, web entry, and provider setup** (`92982b6`). Windows installer and native messages, CLI help and errors, bundled announcements, the PWA manifest, and page metadata are English. The custom-provider instructions copied from Settings match the English guide and bundled examples.
- [x] **Source and maintainer resources** (`70d476e`). Source comments, `AGENTS.md`, bundled Skill references, issue forms, preset copy, deployment messages, and the current release notes are English. The release heading keeps the fullwidth parentheses required by the publishing workflow.
- [x] **Prompt library browsing** (`bd5381c`). English metadata covers all 947 templates, including titles, descriptions, tags, tips, attribution, and preview alt text. Search matches English and Chinese. All canonical records and original prompt payloads match the baseline.
- [x] **Prompt library language and form.** The library remembers the language preference. English entries with editable fields show labels and prefilled defaults. Preview, Use, Append, and Copy share the same resolved text.
- [x] **Build and browser verification**. The production build, 1,494 frontend tests, and 96 Rust tests passed for the localization branch. An unsigned NSIS installer built successfully. The browser smoke test covered the shared interface at desktop and mobile widths, including the catalog and its prompt actions.

## High-value follow-up

- [ ] **English onboarding and documentation images.** Translate the README and mock API guide and link to the Chinese originals. Verify setup, deployment, and troubleshooting against the English menus and examples. Replace the six documentation screenshots with representative English workflows, including populated states and mobile layouts. The English custom-provider guide is already available. [README](../README.md) · [Mock API guide](mock-image-api.md) · [Custom-provider guide](custom-provider-llm-prompt.md)
- [ ] **Windows lifecycle verification.** In an isolated Windows environment, exercise fresh install, upgrade, silent or in-app update, and uninstall. Check the PATH choice, save folder, data retention, first-run messages, and bundled Skill install and removal. Include a signed update once release signing is available. [Installer](../src-tauri/windows/installer.nsi) · [Skill installer](../src-tauri/src/cli/skill.rs)
- [ ] **Compatibility and layout pass.** Use an existing Chinese-era backup to verify profile import, favorites, Agent history, and legacy image mentions through the English UI. Inspect generation, batch input, editing and masks, and data transfer states on desktop and mobile. Include narrow layouts, long names, dark mode, and keyboard navigation.
- [ ] **English publishing imagery.** Replace the Chinese social preview and confirm that a deployed page serves it correctly. Verify English release notes on the next published release and in the app's update view. GitHub release bodies appear as published, so historical releases may still show Chinese. [Social preview](../public/social-preview.png) · [Release workflow](../.github/workflows/tauri-release.yml)
- [ ] **English prompt bodies.** Directly author and review all 947 English bodies in Codex, starting with a representative batch and continuing through the full catalog. The English body catalog starts empty. [Prompt language and fields](#prompt-language-setting)

A selectable bilingual interface is a separate product decision. The current app uses English UI copy and can add a prompt language preference independently.

## Browser checks and screenshots

Save screenshots of each inspected view in `.localization-screenshots/YYYY-MM-DD-<test>/`. Name each image by view and viewport and record the checks and any limits here. Keep the directory local with `/.localization-screenshots/` in the checkout's `.git/info/exclude`.

**2026-11-26 browser smoke test.** A fresh Chromium profile with a Chinese browser locale passed at 1280 × 900 and 390 × 844. The run captured 20 PNGs of Gallery, Help, six Settings tabs, and the Prompt Library search and detail views. English and Chinese search found the same template. Copy, Use, and Append preserved its original prompt. The remote preview image was unavailable in the test environment. Clipboard writes were intercepted in the browser to check their payload.

**2026-11-27 template form smoke test.** Headless Edge passed at 1280 × 900 and 390 × 844 with a browser-only synthetic body. Checked prefilled fields, long-value wrapping, in-place substitutions, blank defaults, draft resets, language persistence, original fallback, Copy, Use, and Append. Screenshots show the detail panel with remote sample images unavailable. Clipboard writes were intercepted to check the payload.

**2026-11-27 prompt language smoke test.** Headless Edge showed English selected by default and English and Chinese in the selector at 1280 × 900 and 390 × 844. The wide view showed the English preview for Bichon shop app icon, switched to the Chinese preview, and retained Chinese after reload. The Windows debug build also opened the updated selector with Vite stopped. Captures are in `.localization-screenshots/2026-11-27-prompt-language/`.

## Repository workflow

- Keep durable conventions in [AGENTS.md](../AGENTS.md). Run `$english-localization` from this repository for follow-up translation and review. The [project skill](../.agents/skills/english-localization/SKILL.md) records the glossary, strings coupled to runtime behavior, and verification steps. [Codex repository instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md) · [Repository skill discovery](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)
- A dedicated translator agent would repeat the same glossary and consume additional context. For the first pass, the skill and a single integration pass keep terminology and shared behavior consistent. Parallel agents become useful for large, independent catalog batches or a read-only compatibility review. Give each batch disjoint stable IDs and a common glossary. Have the main agent merge results and verify coverage. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- Inventory text by feature, including errors, ARIA names, empty states, and native boundaries. Classify each item as interface copy, preserved data, external content, or a runtime contract. Validate template placeholders and search keys before checking the UI at wide and narrow widths. Exercise old backups and mixed English and Chinese image references. [Codex best practices](https://learn.chatgpt.com/guides/best-practices)

## Prompt library browsing

The library uses English titles, descriptions, tags, tips, source labels, and example image descriptions for all 947 shipped templates. The English metadata file uses the stable IDs from the normalized and deduplicated catalog. The English descriptions reuse translations of repeated source phrases for use cases and visual features. Standard image descriptions use the English title. Images with distinct source descriptions have explicit English alt text. Search matches English metadata and taxonomy along with the original Chinese fields and prompt text. The original catalog still supplies template IDs, asset and source URLs, sizes, ordering, and prompt text. [English metadata](../src/lib/promptTemplateEnglishMetadata.json) · [Catalog tests](../src/lib/promptTemplates.test.ts)

For metadata updates, export only `id`, `title`, `description`, `tags`, `tips`, `source`, and `imageAlt` from `BUILT_IN_PROMPT_TEMPLATES`. Leave `prompt` out of the translation input. Check for unmatched IDs, accidental duplicates, missing fields, and labels that diverge from their examples. Run the build and tests, then check English and Chinese search and a template's detail view on desktop and mobile.

### Prompt language setting

The Prompt Library offers English and Chinese. English is the default when there is no saved preference. Existing choices are preserved. Each English variant is keyed by the same stable ID as its source. If English is unavailable for an entry, the preview identifies and uses the source prompt. Use prompt, Append prompt, and Copy template each use the preview's exact text. [English body catalog](../src/lib/promptTemplateEnglishBodies.json) · [Variant resolver](../src/lib/promptTemplateVariants.ts)

### English prompt bodies and editable fields

1. Translate directly from `BUILT_IN_PROMPT_TEMPLATES`. Keep the original wording as close as natural English permits and preserve the exact source structure. Retain the order, line breaks, blank lines, headings, list structure, syntax, numeric specifications, literal image text, and the strength of each instruction or prohibition. Leave source data and attribution intact.
2. Identify genuinely reusable source values while translating. Place `{{field_id}}` at the exact location of the translated value or source placeholder, including at the end only if the source places it there. Reuse the ID for repeated references to the same value. Include a visible English `label` and a single-line `defaultValue` that reconstructs the intended English text in place. Omit `fields` when the prompt has no clear substitutions. Preserve machine-facing tokens and syntax where the source requires them.
3. The detail panel shows those fields above the live preview. Empty values use the defaults. Switching templates resets the draft. The catalog test checks populated IDs, line layout, and declarations against tokens. Review source placement and meaning by reading the original and default-rendered text side by side for each entry. Check exact ID coverage once all 947 are translated.
4. Work in reviewed source batches with meaningful commits. Codex authors the translations directly. Scripts can inventory IDs, assemble authored entries, and validate structure. Keep local-model drafts and translation workflows out of this work.

The figures below describe the original localization workload. Refer to the checklist above for current status.

## Content and token budget

The figures below measure source content. **Han characters** are an inventory unit for Chinese text. For code, **candidate lines** contain Han characters after filtering obvious comment lines. They can contain multiple messages, duplicate text, markup, a regular expression, or a machine-facing string. Classify these lines before translating. The figures for Markdown are whole-file line counts.

| Workstream | Baseline to process |
| --- | --- |
| React and TypeScript UI | **1,664 candidate lines in 114 files, 16,617 Han characters**, excluding the two separately counted modules below and the catalog data. Settings account for 402 lines, prompt-library UI for 44, other components for 678, Zustand for 169, and other libraries, hooks, and entry points for 371. |
| Main documentation | **3 files, 1,129 lines, 10,941 Han characters**. The README has 849 lines and 7,838 Han characters. The custom-provider guide has 2,208 Han characters, and the mock API guide has 895. The README also has six screenshots with Chinese UI. |
| Custom-provider prompt copied from Settings | **102 candidate lines, 2,162 Han characters** in `settingsCustomProvider.ts`. There is overlapping prose in the guide and installable Skill. Reuse the translation where the underlying instructions match. |
| Prompt catalog metadata | **947 titles, 821 distinct descriptions, 463 distinct tags, 16 distinct tips, 85 declared taxonomy labels, and 11 source labels**. About **37,619 Han characters** after deduplicating repeated field values and before image alt text. The 947 alt strings add **11,946 Han characters** if translated independently. Derive a localized alt string from the title where it accurately describes the image. |
| Prompt catalog bodies | **947 prompts, 258,390 Han characters, 335,284 total Unicode code points**. Median length is 222 Han characters, the 95th percentile is 649, and the maximum is 1,648. |
| Windows desktop and installer | **350 candidate lines, 3,153 Han characters** across native Rust code and the NSIS template. The NSIS share is 17 lines and 282 Han characters, plus the configuration and native verification work for English. |
| CLI | **149 candidate lines, 1,471 Han characters** across Rust CLI code and `cliBridge.ts`. |
| Installable Agent Skill | **4 Markdown files, 475 lines, 6,001 Han characters**, plus 17 candidate lines and 167 Han characters in the native Skill installer. |
| Web metadata, announcements, and release copy | **33 candidate lines, 503 Han characters** across the entry page, PWA manifest, two announcement cards and their HTML. The current release note adds **15 lines and 132 Han characters**. The social preview is one raster asset with Chinese text. |
| GitHub and operator-facing copy | Two issue forms have **65 candidate lines and 1,377 Han characters**. Example and sponsor presets have **3 lines and 47 Han characters**. Deployment and developer-tool output has **16 lines and 216 Han characters**. |

### Token allowances for the catalog

Use the selected model's tokenizer to calibrate production batches. These ranges are initial sizing heuristics, with source tokens estimated at **0.7–1.5 per Han character** plus roughly one token per four other source characters. Output uses **0.6–1.2 tokens per Han character** plus the same allowance for retained non-Han material. Actual token counts depend on the model, markup, code, and English phrasing.

| First translation pass | Approximate source input | Approximate English output | Combined text payload |
| --- | ---: | ---: | ---: |
| Deduplicated catalog metadata, with derived alt labels | 28k–58k tokens | 24k–47k tokens | 52k–105k tokens |
| All prompt bodies | 200k–407k tokens | 174k–329k tokens | 374k–736k tokens |

The table covers the text fed to and produced by one translation pass. Budget separately for instructions, glossary, IDs and JSON envelopes, source-code context, implementation edits, review, and retries. A full automated review that re-reads both versions will ingest about the combined text payload again. For UI and documentation, use the content inventory above and measure the extracted strings with the chosen tokenizer before pricing a run. Code scaffolding and Markdown examples can dominate raw file token counts even when they need few translation edits.

## Implementation notes

### 1. Shared interface and locale

- The English interface keeps copy at the existing call sites. The document language is set to English, and history, task details, and update cards use English dates. Translate complete messages and preserve placeholders. Check long English labels at desktop and mobile widths. [App](../src/App.tsx) · [Input bar](../src/components/InputBar.tsx) · [Settings](../src/components/SettingsModal.tsx) · [Store](../src/store.ts)
- If a bilingual interface is in scope later, use a persisted locale preference and a shared, typed message lookup. Cover store actions, platform bridges, validation, accessibility names, and notifications as well as React views. Decide the initial locale, fallback behavior, and browser-language detection as part of that rollout.
- Keep language-sensitive behavior independent from rendered copy. Agent image mentions recognize legacy forms such as `@第2轮图3`. Input image mentions also use hidden markers and may appear in saved drafts and prompts. Preserve legacy parsing and identifiers when introducing English labels. Agent cancellation currently compares a Chinese error string and rewrites a Chinese status prefix. Use stable states or codes for new records and keep a compatibility path for existing records. The default favorites collection has an ID and a legacy name lookup. Localize the system label at display time and preserve user-created names. [Agent references](../src/lib/agentImageReferences.ts) · [Input mentions](../src/lib/promptImageMentions.ts) · [Agent status](../src/lib/agentAssistantBlocks.ts) · [Favorites state](../src/lib/favoriteState.ts)
- Classify messages as app display copy, external provider output, user data, or machine-facing instructions. Translate app copy and preserve raw external responses, user prompts and names, protocol values, and stored IDs. The Agent title instruction already follows the user's message language. Treat the language of Agent output and generated image text as separate product choices from the UI setting. [Agent API](../src/lib/agentApi.ts) · [Persisted state](../src/lib/persistedState.ts)

### 2. Documentation and the custom-provider prompt

- The README and mock API guide still need English editions. Preserve commands, environment variables, JSON keys, endpoints, and explicit anchors. Verify menu paths against the translated interface. Replace four desktop and two mobile README screenshots with views that use English example data. [README](../README.md) · [Mock API guide](mock-image-api.md)
- The English provider prompt copied from Settings shares its schema and examples with the standalone guide and bundled Skill. Keep them synchronized and run the documentation tests when editing any of them. [In-app prompt](../src/lib/settingsCustomProvider.ts) · [Custom-provider guide](custom-provider-llm-prompt.md) · [Skill reference](../skills/gpt-image-studio/references/custom-provider.md) · [Documentation test](../src/lib/skillDocs.test.ts)

### 3. Prompt library metadata and bodies

The catalog assembles **954 source entries**. Runtime normalization and deduplication expose **947 entries**, with 13 categories and 47 of 72 declared subcategories in use. The source catalog includes Chinese titles, descriptions, and bodies, and all 947 previews are externally hosted. Canonical normalization applies source overrides, infers categories, generates fallback text, and deduplicates entries before English metadata is looked up by ID. [Catalog assembly](../src/lib/promptTemplateData.ts) · [Normalization and search](../src/lib/promptTemplates.ts) · [Library UI](../src/components/PromptLibraryModal.tsx)

1. **Translate prompt bodies as a separate payload.** Keep the original and English versions side by side. Preserve placeholders, layout and formatting instructions, literal text, dimensions, names, and references. The substring `中文` occurs in **177** bodies and gives a targeted review queue. A prompt asking for Chinese signage can still have English instructions. Check reuse terms before incorporating upstream English copy.
2. **Wire the selected payload through the UI.** Preview, Use prompt, Append prompt, and Copy template should use the same variant. Test the choice when the UI and prompt languages differ and when an English body is missing. Keep coverage for search in both languages, category filtering, and payload integrity.
3. **Pilot, measure, then batch.** Start with 20–30 templates covering long structured prompts, typography, mixed-language examples, and multiple sources. Record actual token usage and review corrections. Translate successive groups by category or source using the glossary and stable IDs. Validate uniqueness, placeholder parity, coverage, and fallback after each batch. Spot-check generated images across categories. Plan any regeneration of language-specific examples as an asset task.

### 4. Native desktop, CLI, and installable Skill

- **Desktop app and installer.** NSIS bundles English standard pages and English custom copy for PATH, the default save folder, data validation, and uninstall. Rust supplies English messages for the app's native operations. Exercise the installer lifecycle in an isolated environment before considering the Windows copy fully verified. [Tauri config](../src-tauri/tauri.conf.json) · [NSIS template](../src-tauri/windows/installer.nsi) · [Native source](../src-tauri/src)
- **CLI.** Help, progress, stderr, and human-readable results use English. Preserve flags, positional syntax, exit codes, stdout and stderr routing, JSON keys, and machine-readable values when editing messages. [Rust CLI](../src-tauri/src/cli/command.rs) · [CLI bridge](../src/lib/cliBridge.ts)
- **Bundled Skill.** The Windows app copies the English Skill and references to the selected tool's skills directory. Verify install, update detection, and removal. Preserve the Skill identity and command syntax. [Skill package](../skills/gpt-image-studio/SKILL.md) · [Skill installation](../src-tauri/src/cli/skill.rs)

### 5. Publishing, support, and operator content

- The HTML and PWA metadata are English. Replace the remaining Chinese social preview asset and check the deployed path. [Web entry](../index.html) · [PWA manifest](../public/manifest.webmanifest) · [Social image](../public/social-preview.png)
- Both bundled announcements and their iframe content are English. Keep announcement IDs stable so stored dismissals continue to work. The feed reader supports locale filtering for any future locale-specific entries. [Announcement feed](../public/announcements.json) · [Announcement hook](../src/hooks/useAnnouncements.ts)
- The release workflow extracts English notes from `RELEASE.md` using a version heading with a fullwidth opening parenthesis. The app reads the published GitHub body. Future publishing changes should preserve that contract or update the workflow and parsing together. [Release workflow](../.github/workflows/tauri-release.yml) · [Release parsing](../src/lib/releaseUpdates.ts)
- The issue forms, example and sponsor presets, and deployment messages are English. Keep the field IDs, provider IDs, and environment keys stable. Preserve historical commits, license text, and attribution. [Issue forms](../.github/ISSUE_TEMPLATE) · [Presets](../sponsor-presets.json) · [Deploy scripts](../deploy)

## Acceptance checks for follow-up changes

1. Use the glossary in the project Skill. Verify copy through the normal entry points, including loading and failure states, placeholders, long labels, keyboard access, screen-reader names, and dates.
2. Exercise existing saved data when touching identifiers, parsing, or prompts. Review Chinese hits individually for legacy syntax, source prompts, user data, provider output, and third-party text.
3. Run `npm run build` and `npm test`. For native changes, run the Rust tests and exercise the affected Windows or CLI flows. Capture the inspected views and update the checklist with the result.

## Recounting after repository changes

Use `rg -n '\p{Han}'` to locate candidates and exclude tests, catalog data, and obvious comments when sizing the UI. Count the embedded provider prompt and CLI bridge separately. To recount the catalog, load `EXPANDED_PROMPT_TEMPLATES` and the runtime `BUILT_IN_PROMPT_TEMPLATES` export in a TypeScript-capable runner. Tally `Array.from(text).length` and matches of `/\p{Script=Han}/gu` on shipped fields. Deduplicate descriptions, individual tags, tips, and source labels by exact value to estimate reusable translation payload. Use the runtime output for coverage, since counting lines or seeds in the five source modules includes inactive and duplicate entries.
