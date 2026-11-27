---
updated: 2026-11-27
branch: codex/english-localization
commit: ccbe95b
history: []
plan: docs/english-localization-plan.md
---

# Handoff

## Goal

Translate all 947 Prompt Library bodies into English and identify useful editable fields during the same pass. The existing detail panel shows a labeled, prefilled form above the English preview. Use, Append, and Copy all consume the rendered preview text.

## Constraints

- Author every translation directly in the primary Codex session from the normalized `BUILT_IN_PROMPT_TEMPLATES`. Keep translation engines, other models, and the archived local-model draft out of the work. Mechanical tools may inventory IDs, assemble Codex-authored entries, and validate output.
- Match the source's exact structure and order. Translate the wording as closely as natural English permits. Preserve line and blank-line layout, headings, list nesting, structured formats, dimensions, quantities, negative instructions, emphasis, literal text intended to appear in an image, and machine placeholders. Preserve the original catalog and attribution.
- Place a `{{field_id}}` token at the exact source position of a value or placeholder that users can meaningfully customize. Use a trailing field only when the source places the corresponding value at the end. Reuse a token for repeated references to the same value. Never add generic fields to fill a quota.
- Each English record has a `body` string and optional `fields`. Each field has `id`, `label`, and `defaultValue`. IDs match `[a-z][a-z0-9_]*` and are unique within the record. Labels name the value in the UI. Defaults are single-line and restore the faithful English wording with the surrounding syntax supplied by the body. Preserve the source's own machine-facing placeholders when they must remain literal.

## State

- [verified] At `ccbe95b`, the English body catalog contains 47 of the 947 normalized IDs. The bodies were directly authored from canonical prompts and reviewed against normalized source text.
- [verified] Desktop and mobile browser smoke tests against the code at `310c6d0` exercised a synthetic entry with two fields. Defaults, in-place edits, Copy, Use, Append, language persistence, fallback, and draft reset passed. The browser intercepted clipboard writes and remote sample images were unavailable.
- [verified] Vitest checks the line and blank-line pattern, stable IDs, and matching declared field tokens for every populated entry. Those data checks start with zero English records. Synthetic fixtures exercise the translated path, including repeated values and literal text.

## Done since last handoff

- `ccbe95b` added and verified the first 47 directly authored English body records.
- `310c6d0` restored the long-value form control and draft resets, cleared the pilot bodies, and added the source layout and field placement checks. `8114c4f` established the language preference and shared preview and action logic.

## In progress

English body authoring is in progress. The first 47 records are committed; 900 normalized IDs remain.

## Working tree

Single worktree on `codex/english-localization`, with no upstream configured. Existing untracked `.codex/config.toml` is unrelated. The archive branch `codex/temp-local-model-translations` at `5edcca8` is local and unmerged.

## Next steps

1. Continue translating normalized IDs from `BUILT_IN_PROMPT_TEMPLATES` in `src/lib/promptTemplates.ts`; do not assume raw seed prompts match the normalized source.
2. Compare rendered defaults with each normalized original line by line, and check field placement and literal image text. Commit meaningful reviewed batches on this branch and update this handoff.
3. Continue until all 947 IDs are covered. Verify exact ID coverage, original text integrity, structure, and field tokens. Run the build before the full test suite, then check Preview, Use, Append, and Copy with real translated entries at desktop and mobile widths.

## Blockers and open questions

None.

## Relevant files and records

- [English localization plan](english-localization-plan.md)
- [Canonical prompt catalog](../src/lib/promptTemplates.ts)
- [English body catalog](../src/lib/promptTemplateEnglishBodies.json)
- [Variant resolver](../src/lib/promptTemplateVariants.ts) and [tests](../src/lib/promptTemplateVariants.test.ts)
- [Prompt Library detail panel](../src/components/PromptLibraryModal.tsx)

## Run and verify

Run `npm run build` before `npm test`. Start the browser app with `npm run dev`.

On 2026-11-27 at `ccbe95b`, bundled Node passed `node_modules/typescript/bin/tsc -b` and `node_modules/vite/bin/vite.js build`; Vite reported existing large-chunk and stale Browserslist-data warnings. Then `node_modules/vitest/vitest.mjs run --reporter=dot --silent` passed 1,500 tests across 87 files. The focused Prompt Library variant test also passed all 6 tests. Vite and Vitest required workspace file access because the sandboxed Node runtime failed realpath checks. The npm shim failed its integrity check. Earlier headless Edge checks passed at 1280 × 900 and 390 × 844 with synthetic entries; real translated entries have not yet been checked in the browser.

## Gotchas

- The normalized catalog is the source for coverage. Raw input can contain duplicate records.
- A normalized prompt can differ materially from its raw seed, including paragraph structure and wording. Translate and review the runtime `BUILT_IN_PROMPT_TEMPLATES` value; the line-layout test caught this for the initial gallery drafts.
- The Original preference is the default. With an empty English catalog, English selection falls back to the original prompt and shows no editable fields. The previous pilot and machine draft are excluded from the starting catalog.
- Layout tests can catch misplaced line breaks. Source comparison is required to catch mistranslation or a field that replaces the wrong phrase on the same line.
