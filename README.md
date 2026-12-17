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
- **Insights** (production code only, unless a rule says otherwise):
  - *Cycles* at module, package and class level. Module cycles use `main`-scope dependencies only: a test dependency pointing back at the code it tests is normal and Gradle allows it. Each cycle shows its shortest loop, every arrow with its evidence, and the arrows with the fewest references (the cheapest place to break it). *Show on graph* draws just the cycle; the *Highlight cycles* filter (on by default) draws cycle arrows in red on the Module and Code graphs. Module cycles are errors and package cycles warnings in Problems; class cycles stay in Insights.
  - *Metrics* for modules (fan-in, fan-out, instability, depth, modules affected by a change, libraries, files, lines, classes) and packages (fan-in, fan-out, instability, classes, lines), in sortable tables, plus the longest dependency chain (the build's critical path). The module graph can be coloured by any module metric; the inspector shows the numbers for the selected module or package.
  - *Rules*: architecture rules of four kinds — module → module, package/class use, module → library, and ordered layers — each with `deny` or `only` mode, a severity and the source sets it checks. Patterns are globs: `*` within one part of a name, `**` any number of parts (`:feature:**`, `**.domain.**`, `com.squareup.retrofit2:*`). Edit them in a form with a live preview of what each pattern matches, or as JSON; start from templates (none are on until you add them). Breaks appear under the rule and in Problems. Rules last for the session (a re-scan keeps them) and are saved in the analysis JSON or in their own rules file (*Export…* / *Import…*).
- **DI health checks** (in Problems): missing bindings, the same type bound twice where one component sees both, scope mismatches (a `@Singleton` binding in an `ActivityComponent` module; a binding needing something only a narrower component provides) and dependency cycles not broken by `Provider<T>` / `Lazy<T>` are errors for Dagger / Hilt (warnings when the build runs no Dagger or Hilt compiler); Koin missing definitions and cycles are warnings, since Koin finds out at run time and untyped definitions can hide a provider. Providers nothing asks for are notes. Each finding links to the binding in the DI graph.
- **Problems** lists everything above by severity and kind (build files, code vs. build, cycles, dependency injection, rules), each with the file and line and jumps into the graphs. Cycles, metrics and checks are worked out when an analysis is opened, so older saved analyses get them too.
- **About:** the header's person icon (or *Built by …* on the home screen, or ⌘K → *About the developer*) shows who made CodeBuddy and how it is built. The photo is embedded, so it works offline too; links open only when clicked.
- **Save / open:** *Save analysis as JSON* stores the model, the code graph, the DI graph, filters and architecture rules; *Open saved analysis* (or drop the `.json` on the home screen) reopens it without the project folder.

Shortcuts: `1` Modules, `2` Code, `3` DI, `4` Libraries, `5` Insights, `6` Problems, `⌘K` / `Ctrl K` search, `Esc` clears a cycle view, focus or selection.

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
  - `analysis/` — cycles (iterative Tarjan), metrics, DI health checks, the architecture-rules engine and the rules file format
  - `snapshot.ts` — the saved-analysis JSON format
- `src/workers/` — analysis worker and its protocol
- `src/app/` — React UI (shadcn/ui, Tailwind): `views/` screens, `workspace/` panels, `graph/` canvas and palette, `code/`, `di/` and `insights/` tabs, `about/` the About dialog (copy and links in `about/developer.ts`)
- `test/` — Vitest; `test/fixtures/synthetic/` small committed projects; `test/golden/` expected models of the pinned open-source projects
- `e2e/` — Playwright file:// tests
