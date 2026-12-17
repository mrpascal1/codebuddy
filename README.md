# CodeBuddy

Offline Android dependency-graph analyzer. Open `dist/index.html` straight from disk (no server, no network) in Chrome, Edge, Firefox or Safari, pick an Android project folder, and explore Gradle module, class, package, library and DI (Dagger/Hilt, Koin) graphs.

Nothing is uploaded and nothing is stored in the browser. Keep results with JSON export/import.

## What works today
- **Gradle model, read statically (Gradle is never run):** `settings.gradle(.kts)` includes and project dirs, Kotlin DSL and Groovy build scripts, version catalogs (`libs.versions.toml` and extra catalogs from settings), typesafe project accessors, `buildSrc` constants and `ext` values.
- **Convention plugins:** precompiled script plugins and binary plugins registered in `gradlePlugin { }` (their `apply` code and helper functions are read), `apply from:` scripts, and `allprojects` / `subprojects` / `project(":x") { }` blocks.
- **Variants, KMP and composite builds:** build types and flavors, KMP targets and source-set dependencies, `includeBuild` with dependency substitution.
- **Explained edges:** every dependency keeps the file, line and text that declared it, the chain it came through (convention plugin → bundle → …), and whether it is exact or inferred (declared under a condition that cannot be evaluated statically). Everything that could not be read is listed under **Problems**.
- **Workspace:** module graph (ELK layered layout, grouping by folder, focus on a module's neighbourhood, filters for scope / build type / flavor / build logic), module tree, inspector, libraries table with version conflicts, ⌘K / Ctrl K search, light and dark themes.
- **Code graph (Java and Kotlin):** every type name written in the code becomes a reference: supertypes, constructor parameters, fields, signatures, generics, annotations, and names used in bodies (`Foo()`, `Foo.bar()`, `Foo::class`, casts), plus imported top-level and extension functions. Names are resolved through imports (including aliases and wildcards), the same package, nested classes and fully qualified names, and matched to the right module, source set and flavor. The **Code** tab shows packages, files or classes (nested classes fold into their outer class), grouped by module, with focus, scope and evidence for every reference. Classes from outside the project are listed by package and can be drawn as grey nodes; CodeBuddy doesn't guess which library they come from.
- **Code vs. build checks:** a module using another module's classes without declaring a dependency on it (including "only gets it through the api dependency of X"), and module dependencies that no Java or Kotlin code uses (marked *possibly unused*: XML layouts, resources, reflection and dependency injection alone aren't checked).
- **Dependency injection (Dagger 2, Hilt, Koin):** the **DI** tab has two levels. *Containers* shows Hilt components (nested Singleton → ActivityRetained → ViewModel / Activity → Fragment …), Dagger `@Component` / `@Subcomponent`, Dagger and Hilt modules, Koin modules, scopes and `startKoin` / `@KoinApplication`, linked by how they are declared (installed in, includes, replaces, loads) and by what their bindings need from each other. *Bindings* shows each provided type (keyed by type and qualifier) and each injection site, drawn inside its container, with an arrow to whatever provides each need.
  - Dagger / Hilt: `@Inject` constructors and members, `@Provides`, `@Binds`, `@BindsInstance`, `@BindsOptionalOf`, multibindings (`@IntoSet`, `@IntoMap` with map keys, `@ElementsIntoSet`, `@Multibinds`), `@AssistedInject` / `@AssistedFactory`, `@HiltViewModel`, `@HiltWorker`, `@EntryPoint`, `@AndroidEntryPoint`, `@HiltAndroidApp`, `@DefineComponent`, `@TestInstallIn`, qualifiers (`@Named` and custom), `Provider<T>` / `Lazy<T>`.
  - Koin: `module { }` with `single` / `factory` / `scoped` / `viewModel` / `worker` / `fragment` and their `…Of(::Class)` forms, `bind` / `binds`, `named(…)`, `scope<T> { }`, `includes(…)`, `startKoin { modules(…) }`, lookups (`get()`, `inject()`, `by viewModel()`, `koinViewModel()`, `koinInject()`), and Koin Annotations (`@Module`, `@ComponentScan`, `@Configuration`, `@Single`, `@Factory`, `@KoinViewModel`, `@KoinWorker`, `@InjectedParam`).
  - JSR-330 annotations (`@Inject`, `@Singleton`, `@Named`) count for the framework the Gradle module depends on; when it has both or neither, the class counts for both and is marked *inferred*.
  - Needs nothing provides are drawn as dashed *no provider found* nodes and explained in the inspector. Types the framework provides (Hilt's `@ApplicationContext Context`, `SavedStateHandle`, Koin's `androidContext()` …) are never counted as missing and are drawn only with the *Framework-provided types* filter. The view follows the source-set, flavor and build-type filter; `@TestInstallIn` modules appear only when test code is shown.
  - The module-dependency inspector lists the injections behind each module arrow, and the class inspector in the Code tab lists what a class provides and receives, with a jump to the DI tab.
- **Save / open:** *Save analysis as JSON* stores the model, the code graph, the DI graph and filters; *Open saved analysis* (or drop the `.json` on the home screen) reopens it without the project folder.

Shortcuts: `1` Modules, `2` Code, `3` DI, `4` Libraries, `5` Problems, `⌘K` / `Ctrl K` search, `Esc` clears focus or selection.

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
- tree-sitter parses Java and Kotlin (`.kt` and `.gradle.kts`) in a pool of workers; the main thread reads file bytes and transfers them (WebKit workers can't read `File` objects from `file://`). In Chrome/Edge a re-scan re-parses only files whose size or date changed; that cache lives in memory only. Groovy `build.gradle` files use a focused tokenizer: the available Groovy grammar mis-parsed 38 of 42 real build files.
- ELK layout runs in its own inline worker (`src/app/graph/elkLayout.ts`).
- The analysis worker never reads files itself: under `file://`, WebKit workers cannot read any Blob. The main thread reads files when the worker asks and transfers the bytes (`src/workers/client.ts`).

## Layout
- `src/core/` — analysis, pure TypeScript, no DOM (runs in workers and in Node tests)
  - `gradle/` — Kotlin DSL and Groovy readers into one IR (`ir.ts`), the script interpreter (`script.ts`), and the project assembler (`analyze.ts`)
  - `code/` — Java and Kotlin fact extraction and name resolution
  - `di/` — Dagger / Hilt / Koin fact extraction (`extract.ts`) and the binding resolver (`resolve.ts`)
  - `graph/` — what each view shows (module, code and DI graphs; filters, variants, focus)
  - `snapshot.ts` — the saved-analysis JSON format
- `src/workers/` — analysis worker and its protocol
- `src/app/` — React UI (shadcn/ui, Tailwind): `views/` screens, `workspace/` panels, `graph/` canvas and palette
- `test/` — Vitest; `test/fixtures/synthetic/` small committed projects; `test/golden/` expected models of the pinned open-source projects
- `e2e/` — Playwright file:// tests
