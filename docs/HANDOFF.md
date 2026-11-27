---
updated: 2026-11-27
branch: codex/english-localization
commit: e1ebee0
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

- [verified] The working catalog contains all 947 normalized IDs. All entries are directly authored from `BUILT_IN_PROMPT_TEMPLATES`; Vite SSR confirms exact ID coverage, no extras, and valid default-rendered line and blank-line layout, field-token/declaration parity, field IDs, and single-line defaults. `src/lib/promptTemplates.ts` is unchanged.
- [verified] Desktop browser checks exercised a real translated entry (`image2hub-bichon-shop`). The editable app name updated the English preview; Use and Append inserted the rendered text; Copy displayed its success toast. The current browser bridge does not expose a viewport override, so this real-entry check was not repeated at mobile width. Earlier desktop/mobile smoke tests at 1280 × 900 and 390 × 844 used synthetic entries.
- [verified] Vitest checks the line and blank-line pattern, stable IDs, and matching declared field tokens for every populated entry. Those data checks start with zero English records. Synthetic fixtures exercise the translated path, including repeated values and literal text.

## Done since last handoff

- `ccbe95b` added the first 47 English body records. A later checkpoint added 452 more; subsequent reviewed batches raised the catalog to 779 and then 860. The final reviewed batches add the remaining 87 records, completing the catalog with structured prompts, image-editing prompts, and lifestyle, product, and portrait photography.
- `310c6d0` restored the long-value form control and draft resets, cleared the pilot bodies, and added the source layout and field placement checks. `8114c4f` established the language preference and shared preview and action logic.

## In progress

English body authoring is complete. All 947 normalized IDs are covered and validated.

## Working tree

Single worktree on `codex/english-localization`, with no upstream configured. Existing untracked `.codex/config.toml` is unrelated. The archive branch `codex/temp-local-model-translations` at `5edcca8` is local and unmerged.

## Next steps

1. Translation, field annotation, exact ID coverage, default-rendered line and blank-line checks, and field-token validation are complete.
2. `npm run build` passed before `npm test -- --run --reporter=dot --silent` passed all 1,500 tests across 87 files.
3. A real translated entry passed desktop checks for the editable form, Preview, Use, Append, and Copy. The real-entry mobile-width check remains open because the current browser bridge cannot set a viewport size.

## Blockers and open questions

The real translated-entry mobile-width check remains unverified. The available CUA browser bridge does not expose a viewport override; the earlier 390 × 844 smoke check used a synthetic entry.

## Relevant files and records

- [English localization plan](english-localization-plan.md)
- [Canonical prompt catalog](../src/lib/promptTemplates.ts)
- [English body catalog](../src/lib/promptTemplateEnglishBodies.json)
- [Variant resolver](../src/lib/promptTemplateVariants.ts) and [tests](../src/lib/promptTemplateVariants.test.ts)
- [Prompt Library detail panel](../src/components/PromptLibraryModal.tsx)

## Run and verify

Run `npm run build` before `npm test`. Start the browser app with `npm run dev`.

At the 659-, 779-, and 947-entry checkpoints, `npm run build` passed before `npm test -- --run --reporter=dot --silent` passed all 1,500 tests across 87 files. Final Vite SSR validation confirmed 947 catalog entries against 947 normalized prompts, with zero missing IDs, zero extras, and no field, token, or default-layout errors. The original prompt catalog is unchanged. Vite reported the existing large-chunk, stale Browserslist-data, and non-module script warnings. Tests caught and prompted fixes to translated line layouts. Vite and Vitest require workspace file access in this environment. Earlier headless Edge checks passed at 1280 × 900 and 390 × 844 with synthetic entries; a real translated entry passed the form and action checks at desktop width. The current browser bridge cannot set mobile viewport dimensions.

## Gotchas

- The normalized catalog is the source for coverage. Raw input can contain duplicate records.
- A normalized prompt can differ materially from its raw seed, including paragraph structure and wording. Translate and review the runtime `BUILT_IN_PROMPT_TEMPLATES` value; the line-layout test caught this for the initial gallery drafts.
- The Original preference is the default. With an empty English catalog, English selection falls back to the original prompt and shows no editable fields. The previous pilot and machine draft are excluded from the starting catalog.
- Layout tests can catch misplaced line breaks. Source comparison is required to catch mistranslation or a field that replaces the wrong phrase on the same line.
