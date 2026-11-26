# Agent instructions for GPT Image Studio

## Project

- The frontend uses React 19, Vite, and TypeScript, with Zustand for state and Tailwind CSS for styling.
- Work in src/. Vite generates dist/.
- Use npm and keep package-lock.json in sync.

| Task | Command |
|---|---|
| Install dependencies | npm install |
| Start the development server | npm run dev |
| Build | npm run build |
| Run tests | npm test |
| Watch tests | npm run test:watch |
| Generate the third-party notices | npm run notices |

Install cargo-about with `cargo install cargo-about --version 0.9.2 --locked --features cli` before generating notices.

- Run Vitest locally. Keep push and pull request workflows focused on their current jobs.
- Add lint or formatter configuration only when requested.
- Follow .gitattributes. Most files use LF, and PowerShell scripts use CRLF. Format Rust with `cargo fmt`.

## Code style

Follow the style of the file and surrounding code first. Prefer direct implementations with few abstractions. Inline one-off operations of a few lines. Extract a helper when nontrivial logic has multiple callers. Finish the implementation, including error paths, before handing it off.

- Use two spaces, single quotes, no semicolons, and parentheses around every arrow function parameter. Keep lines readable.
- Use ESM imports, `const` where possible, and ES2020-compatible TypeScript. Use type inference and keep `any` limited to cases that need it.
- Use PascalCase for components and types, camelCase for files and local names, and UPPER_SNAKE_CASE for module constants. Prefer short, clear local names such as `ctx`, `msg`, and `err`.
- Prefer property access when the owner makes a value clearer. Destructure React props, hook results, or parameters where it helps readability.
- Use early returns and avoid deeply nested branches. Name constants when reused, when their meaning needs explanation, or when they are important tuning values.
- Validate external API responses, URL parameters, and persisted records. Use internal types directly where they guarantee a value.

Group imports in this order: React, third-party packages, local types, then local modules. Put shared types in src/types.ts and local types near the top of the file.

Use function components and hooks. Put components in src/components/, hooks in src/hooks/, and helpers in src/lib/. Order Tailwind classes by related purpose when it helps readability. Split large components, especially those approaching 800 lines, along existing UI or behavior boundaries.

Use `try/catch` around network and file operations as needed and log unexpected failures with `console.warn` or `console.error`. Add error handling for cases the operation can actually encounter.

## Comments and copy

Write comments in English. Explain why the code needs the constraint or workaround. Describe current behavior and leave implementation history to commits. For an empirical compatibility rule or timeout, record the conclusion and the relevant values.

- Use the repository skill `$english-localization` for English localization. See [the localization plan](docs/english-localization-plan.md) for scope and verification.
- Use concise, natural English for app copy. Keep terms consistent, preserve established technical names, and put short examples in placeholders where useful.
- Omit the final period on short toasts, empty states, status lines, and tooltips. Use normal sentence punctuation in dialog text and setting descriptions.
- Refer to menu paths as Settings → General. Use English quotation marks where quoting a label helps. In GitHub form markup, bold the menu path with `<b>`.
- Prefer `ViewportTooltip` or another existing tooltip component. Place descriptions under settings and refer to a numeric setting as “this value.”
- Show a tooltip when a number is out of range. Restore the saved value on blur.
- Break dialog copy into short paragraphs. Use `scrollbar-gutter: stable` where content growth would shift the layout.
- Follow the existing SVG, button, and card styles. Let labels wrap or give them enough space. Keep errors neutral and explain the next action if there is one.
- Use the lobe-icons skill for AI brand marks. Reuse existing SVGs and preserve their license notices when available.
- Keep the README, release notes, and interface focused on features and required setup.

## Releases

Before preparing a release, review all unpushed commits on the current branch and any uncommitted changes. Use the final user-visible changes to write RELEASE.md. Replace the previous release entry and use the actual release date.

- Keep the heading format `## vVERSION（YYYY-MM-DD）`. The release workflow uses the fullwidth opening parenthesis to find the version heading.
- Use only the applicable sections for added features, changes, fixes, and contributions. Write complete bullet sentences with ending punctuation.
- For a large feature, state the user-facing result in the main bullet, with indented bullets for the entry point and important capabilities. Use one complete sentence per detail. Use one bullet for small changes.
- Put related PR or issue numbers at the end of the primary bullet, following existing release notation. Thank outside contributors by username and PR in the contributions section.

Update all of these when bumping the version:

- `version` in package.json, and both the top-level and root-package version fields in package-lock.json.
- `CACHE_NAME` in public/sw.js so the service worker can clear older caches on activation.
- The version and date in the RELEASE.md heading.
- `version` in src-tauri/Cargo.toml and the `gpt-image-studio` package version in src-tauri/Cargo.lock. tauri.conf.json reads the version from package.json.

Tauri signs update packages using `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Configure both in GitHub Secrets. For a local signed build, pass them as environment variables. Keep secrets out of files and commits. The published release needs the installer, its `.sig` file, and `latest.json` for in-app updates.

Pushing a `vVERSION` tag runs .github/workflows/tauri-release.yml. It checks the tag against package.json and Cargo.toml, builds the Windows NSIS installer, and uploads the installer, signature, and `latest.json`. The final step uses `gh release edit` to set the title to the tag, copy the matching RELEASE.md section into the body, and publish a stable release. Write the release notes before tagging. Tauri's release action will not reuse a manually created draft. The client uses `releases/latest/download/latest.json` and requires a stable release. If a published release needs a fix, publish a new version.

GitHub Pages (.github/workflows/deploy.yml), the Vercel tag deployment, and Docker builds wait for the Tauri release when a signing key is configured. Without a signing key, the client build is skipped and the tag triggers those deployments directly.

When editing src-tauri/windows/installer.nsi or upgrading `@tauri-apps/cli`, check the current upstream template. Build with `npm run tauri:build` and verify clean installation, upgrade, and uninstall on Windows.

After updating versions, search for the previous version to catch missed references. Keep historical release references as published. Run `npm run build` and `npm test`, then review the final diff before release.

## Architecture

- Use permissive dependencies such as MIT, Apache 2.0, BSD, ISC, Zlib, or public-domain software. Check terms before adding a dependency. GPL, AGPL, and LGPL dependencies are outside this project's allowed licenses. Unmodified indirect MPL-2.0 dependencies bundled by Tauri are acceptable with their source locations recorded.
- After changing frontend or Rust dependencies, run `npm run notices` and commit src/assets/third-party-notices.txt. The file is shared by the web and desktop apps under Settings → About → Third-party licenses. If npm does not include a license file, copy the matching upstream license into third-party-licenses/npm/. If Rust introduces a new permissive license, verify it and add it to `accepted` in src-tauri/about.toml.
- Keep standalone helpers in src/lib/. Reuse helpers such as `blobToDataUrl`. Let src/store.ts define state and action entry points. For larger features, use a small module, hook, or component where it clarifies an existing boundary.
- Preserve Zustand persistence and IndexedDB compatibility in src/store.ts. Check the `normalize*` functions when changing stored data. Decide whether new state needs persistence and how existing installations will load it.
- Preserve old provider configurations when changing src/lib/apiProfiles.ts.
- When changing the IndexedDB schema in src/lib/db.ts, increment `DB_VERSION` and handle it in `onupgradeneeded`.

Run `npm run build` before `npm test`. When dependencies change, also regenerate the notices.
