# CodeBuddy

Offline Android dependency-graph analyzer. Open `dist/index.html` straight from disk (no server, no network) in Chrome, Edge, Firefox or Safari, pick an Android project folder, and explore Gradle module, class, package, library and DI (Dagger/Hilt, Koin) graphs.

Nothing is uploaded and nothing is stored in the browser. Keep results with JSON export/import.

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

## Layout
- `src/core/` — analysis, pure TypeScript, no DOM (runs in workers and in Node tests)
- `src/workers/` — parse worker and its protocol
- `src/app/` — React UI (shadcn/ui, Tailwind)
- `test/` — Vitest; `test/fixtures/synthetic/` small committed projects
- `e2e/` — Playwright file:// tests
