# CodeBuddy

Offline Android dependency-graph analyzer. Open `dist/index.html` straight from disk (no server, no network) in Chrome, Edge, Firefox or Safari, pick an Android project folder, and explore Gradle module, class, package, library and DI (Dagger/Hilt, Koin) graphs.

Nothing is uploaded and nothing is stored in the browser. Keep results with JSON export/import.

## What works today
- **Gradle model, read statically (Gradle is never run):** `settings.gradle(.kts)` includes and project dirs, Kotlin DSL and Groovy build scripts, version catalogs (`libs.versions.toml` and extra catalogs from settings), typesafe project accessors, `buildSrc` constants and `ext` values.
- **Convention plugins:** precompiled script plugins and binary plugins registered in `gradlePlugin { }` (their `apply` code and helper functions are read), `apply from:` scripts, and `allprojects` / `subprojects` / `project(":x") { }` blocks.
- **Variants, KMP and composite builds:** build types and flavors, KMP targets and source-set dependencies, `includeBuild` with dependency substitution.
- **Explained edges:** every dependency keeps the file, line and text that declared it, the chain it came through (convention plugin → bundle → …), and whether it is exact or inferred (declared under a condition that cannot be evaluated statically). Everything that could not be read is listed under **Problems**.
- **Workspace:** module graph (ELK layered layout, grouping by folder, focus on a module's neighbourhood, filters for scope / build type / flavor / build logic), module tree, inspector, libraries table with version conflicts, ⌘K / Ctrl K search, light and dark themes.
- **Save / open:** *Save analysis as JSON* stores the model and filters; *Open saved analysis* (or drop the `.json` on the home screen) reopens it without the project folder.

Class, package and DI graphs come in the next milestones.

## Use
```bash
npm install
npm run build        # → dist/index.html (one self-contained file)
open dist/index.html
```
Chrome/Edge use the native folder picker and can re-scan in place. Firefox/Safari open the folder as a one-time upload (or drag-and-drop).

## Develop
| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server with hot reload |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit and golden tests (Vitest, Node) |
| `npm run fixtures` | Clone pinned open-source Android projects into `test/fixtures/oss/` (git-ignored) |
| `npm run e2e` | Build first; then Playwright opens `dist/index.html` via `file://` in Chromium, Firefox and WebKit |

## How it works offline
- Everything is inlined into one HTML file by `vite-plugin-singlefile`; wasm is embedded with the `?base64` import plugin in `vite.config.ts`.
- Workers are classic (IIFE) inline blob workers: Chrome rejects module workers from `blob:` URLs on `file://`.
- tree-sitter parses Java and Kotlin (`.kt` and `.gradle.kts`). Groovy `build.gradle` files use a focused tokenizer: the available Groovy grammar mis-parsed 38 of 42 real build files.
- ELK layout runs in its own inline worker (`src/app/graph/elkLayout.ts`).
- The analysis worker never reads files itself: under `file://`, WebKit workers cannot read any Blob. The main thread reads files when the worker asks and transfers the bytes (`src/workers/client.ts`).

## Layout
- `src/core/` — analysis, pure TypeScript, no DOM (runs in workers and in Node tests)
  - `gradle/` — Kotlin DSL and Groovy readers into one IR (`ir.ts`), the script interpreter (`script.ts`), and the project assembler (`analyze.ts`)
  - `graph/` — what the module graph shows (filters, variants, focus)
  - `snapshot.ts` — the saved-analysis JSON format
- `src/workers/` — analysis worker and its protocol
- `src/app/` — React UI (shadcn/ui, Tailwind): `views/` screens, `workspace/` panels, `graph/` canvas and palette
- `test/` — Vitest; `test/fixtures/synthetic/` small committed projects; `test/golden/` expected models of the pinned open-source projects
- `e2e/` — Playwright file:// tests
