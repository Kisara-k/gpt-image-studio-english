---
updated: 2026-11-27
branch: codex/english-localization
commit: 9e36bc3
history: []
plan: docs/english-localization-plan.md
---

# Handoff

## Goal

Translate all 947 Prompt Library bodies into English and identify useful editable fields during the same pass. The existing detail panel shows a labeled, prefilled form above the English preview. Use, Append, and Copy all consume the rendered preview text.

## Constraints

- Author every translation directly in the primary Codex session or by same-model subagents from the normalized `BUILT_IN_PROMPT_TEMPLATES`. Keep translation engines, other models, and the archived local-model draft out of the work. Mechanical tools may inventory IDs, assemble authored entries, and validate output.
- Match the source's exact structure and order. Translate the wording as closely as natural English permits. Preserve line and blank-line layout, headings, list nesting, structured formats, dimensions, quantities, negative instructions, emphasis, literal text intended to appear in an image, and machine placeholders. Preserve the original catalog and attribution.
- Place a `{{field_id}}` token at the exact source position of a value or placeholder that users can meaningfully customize. Use a trailing field only when the source places the corresponding value at the end. Reuse a token for repeated references to the same value. Never add generic fields to fill a quota.
- Each English record has a `body` string and optional `fields`. Each field has `id`, `label`, and `defaultValue`. IDs match `[a-z][a-z0-9_]*` and are unique within the record. Labels name the value in the UI. Defaults are single-line and restore the faithful English wording with the surrounding syntax supplied by the body. Preserve the source's own machine-facing placeholders when they must remain literal.

## State

- [verified] The working catalog contains 779 of the 947 normalized IDs. All entries are directly authored from `BUILT_IN_PROMPT_TEMPLATES`; Vite SSR confirms there are no extra IDs and validates default-rendered line and blank-line layout, field-token/declaration parity, field IDs, and single-line defaults.
- [verified] Desktop browser checks exercised a real translated entry (`image2hub-bichon-shop`). The editable app name updated the English preview; Use and Append inserted the rendered text; Copy displayed its success toast. The current browser bridge does not expose a viewport override, so this real-entry check was not repeated at mobile width. Earlier desktop/mobile smoke tests at 1280 × 900 and 390 × 844 used synthetic entries.
- [verified] Vitest checks the line and blank-line pattern, stable IDs, and matching declared field tokens for every populated entry. Those data checks start with zero English records. Synthetic fixtures exercise the translated path, including repeated values and literal text.

## Done since last handoff

- `ccbe95b` added the first 47 English body records. A later checkpoint added 452 more; subsequent reviewed batches raised the catalog to 659. The current reviewed working batch adds another 120 directly authored records, including icon prompts, art-editorial and character sheets, portrait prompts, and gallery prompts.
- `310c6d0` restored the long-value form control and draft resets, cleared the pilot bodies, and added the source layout and field placement checks. `8114c4f` established the language preference and shared preview and action logic.

## In progress

English body authoring is in progress. 779 records are reviewed in the working tree; 168 normalized IDs remain.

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

At the prior 659-entry checkpoint, `npm run build` passed before `npm test -- --run --reporter=dot --silent` passed all 1,500 tests across 87 files. At the current 779-entry checkpoint, the same build passed before the full suite again passed all 1,500 tests across 87 files. Vite SSR confirmed 779 catalog entries against 947 normalized prompts, with zero extras and no field or default-layout errors. Vite reported the existing large-chunk, stale Browserslist-data, and non-module script warnings. Tests caught and prompted fixes to translated line layouts. Vite and Vitest require workspace file access in this environment. Earlier headless Edge checks passed at 1280 × 900 and 390 × 844 with synthetic entries; a real translated entry passed at desktop width, but the current browser bridge cannot set mobile viewport dimensions.

## Gotchas

- The normalized catalog is the source for coverage. Raw input can contain duplicate records.
- A normalized prompt can differ materially from its raw seed, including paragraph structure and wording. Translate and review the runtime `BUILT_IN_PROMPT_TEMPLATES` value; the line-layout test caught this for the initial gallery drafts.
- The Original preference is the default. With an empty English catalog, English selection falls back to the original prompt and shows no editable fields. The previous pilot and machine draft are excluded from the starting catalog.
- Layout tests can catch misplaced line breaks. Source comparison is required to catch mistranslation or a field that replaces the wrong phrase on the same line.
