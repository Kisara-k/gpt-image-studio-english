---
name: english-localization
description: Translate or review GPT Image Studio interface copy in English, including accessibility labels, notifications, Settings, and Windows messages. Use for localization and remaining-Chinese audits.
---

# English localization

Read `docs/english-localization-plan.md` for the current milestone and the relevant surface inventory. Use **prompt**, **reference image**, **mask**, **sketch board**, **task**, **collection**, **provider**, **API profile**, **Gallery**, and **Agent** consistently. Use sentence case for labels and actions. Match menu names in help and use `Settings → Data Management` for paths.

For Prompt Library browsing, export only the normalized metadata fields and join English translations by template ID. If the task includes prompt bodies, keep the original payload and add the requested language as a separate variant.

- Work through one feature at a time, including its accessible names, empty states, errors, toasts, and native messages. Edit English copy at its existing call site for the English-only interface.
- Search with `rg -n '\p{Han}' src src-tauri/src public index.html`. Classify hits before editing. For example, `@第2轮图3`, the input mention delimiters, the legacy default collection name, and release heading syntax are read by parsers or persisted state. Accept legacy values when the UI starts writing English equivalents. Keep user and provider text intact.
- Preserve API fields, format placeholders, shortcuts, URLs, stable IDs, and destructive-action behavior. Translate full messages with their punctuation and use an English locale for dates.
- Run `npm run build` and `npm test`. Check the feature at wide and narrow widths, using existing saved data where relevant. For desktop changes, run the affected Rust checks and exercise the Windows surface. Report remaining Chinese by purpose and any verification that could not be performed.
- Save screenshots of the views inspected during localization checks in `.localization-screenshots/YYYY-MM-DD-<test>/`. Use filenames that name the view and viewport. Record the run and its limits in the localization plan, and keep the screenshots out of commits.
