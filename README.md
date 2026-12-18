# CodeBuddy

Offline Android dependency-graph analyzer. One HTML file: open it straight from disk (no server, no network) in Chrome, Edge, Firefox or Safari, pick an Android project folder, and explore Gradle module, class, package, library and DI (Dagger/Hilt, Koin) graphs and class quality metrics.

Nothing is uploaded and nothing is stored in the browser. Keep results with JSON export/import; export graphs, tables and a report from *Export…*.

## Download
**[Download codebuddy.html](https://github.com/mrpascal1/codebuddy/releases/latest/download/codebuddy.html)** (latest release), then double-click it or drag it into a browser window. No install, no build and no internet connection needed.

- Or use it without downloading: **https://mrpascal1.github.io/codebuddy/** (the same file; it still runs entirely in your browser).
- Every release, with notes and a SHA-256 checksum (`codebuddy.html.sha256`), is on the [Releases page](https://github.com/mrpascal1/codebuddy/releases). To check a download: `shasum -a 256 -c codebuddy.html.sha256` (macOS) or `sha256sum -c codebuddy.html.sha256` (Linux), with both files in the same folder.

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
- **Quality** (class metrics, in the spirit of CodeMR): every Java and Kotlin class measured for
  - *size*: lines of code (non-blank, non-comment), methods, fields;
  - *complexity*: WMC (sum of the methods' cyclomatic complexity, plus constructors and initialisers), the most complex method, RFC (approximate: called methods are matched by name), depth of inheritance (shown as `≥ n` when the chain leaves the project);
  - *coupling*: CBO (distinct project classes it uses or that use it, inheritance not counted), afferent coupling, children, plus the library classes it uses;
  - *lack of cohesion*: LCOM4, the groups of methods that share no field and don't call each other (not given for interfaces and Kotlin files).

  Kotlin top-level functions and properties are measured as their file; a companion object's members count as the class's static ones; nested classes get their own rows under the outer class. Each metric falls into one of five levels (low → very high) by four editable thresholds (*Thresholds*, saved in the analysis JSON). The tab has an *Overview* (share of code at each level for coupling, complexity, cohesion and size, and the classes to look at first), a *Map* (treemap, sunburst or circle packing: area is lines of code, colour the level of any attribute or metric; click a module or package to zoom in, a class to inspect it; arrow keys, Enter and Backspace work too) and a sortable *Classes* table. The inspector shows a bar per metric and the methods by complexity. Classes high or very high in coupling, complexity *and* lack of cohesion are warnings in Problems. Metrics follow the scope filter (production code by default).
- **DI health checks** (in Problems): missing bindings, the same type bound twice where one component sees both, scope mismatches (a `@Singleton` binding in an `ActivityComponent` module; a binding needing something only a narrower component provides) and dependency cycles not broken by `Provider<T>` / `Lazy<T>` are errors for Dagger / Hilt (warnings when the build runs no Dagger or Hilt compiler); Koin missing definitions and cycles are warnings, since Koin finds out at run time and untyped definitions can hide a provider. Providers nothing asks for are notes. Each finding links to the binding in the DI graph.
- **Problems** lists everything above by severity and kind (build files, code vs. build, cycles, dependency injection, rules, class quality), each with the file and line and jumps into the graphs. Cycles, metrics and checks are worked out when an analysis is opened, so older saved analyses get them too.
- **About:** the header's person icon (or *Built by …* at the top or bottom of the home screen, or ⌘K → *About the developer*) shows who made CodeBuddy and how it is built. The photo is embedded, so it works offline too; links open only when clicked.
- **Export** (project ⋯ menu → *Export…*, or ⌘K → *Export…*): one dialog for everything that leaves CodeBuddy, all following the current scope / flavour filter.
  - *Module, Code and DI graphs*: the whole current graph (same level, filters, focus and colours, not just what is on screen) as **SVG** or **PNG** (1×, 2× or 3×), always in light colours with a title, the filter and a legend; or as **Mermaid** or **DOT** text (download or copy) with groups as nested subgraphs and edge styles kept. Mermaid output warns past 500 links or 50,000 characters, which some renderers refuse. Very large PNGs are scaled down to fit the browser's canvas limit, and the dialog says so.
  - *Quality map*: the current map (treemap, sunburst or circles), zoom and colour, as SVG or PNG with a legend.
  - *Tables* (CSV, comma-separated, UTF-8 with BOM, formula-safe): module and package metrics, classes with every quality metric and level, problems, cycles, libraries and DI bindings. Pick one for a `.csv`, several for one `.zip`.
  - *HTML report*: one static page (no scripts, no network, printable) with an overview, the module graph, problems, cycles, metrics, class quality, libraries and DI. Long tables show the 500 worst rows and point to the CSV for the rest.
  - Files are named `<project>-<view>-<level>.<ext>`, e.g. `nowinandroid-code-packages.svg`.
- **Save / open:** *Save analysis as JSON* stores the model, the code graph and class metrics, the DI graph, filters, architecture rules and edited quality thresholds; *Open saved analysis* (or drop the `.json` on the home screen) reopens it without the project folder.

Shortcuts: `1` Modules, `2` Code, `3` DI, `4` Libraries, `5` Insights, `6` Quality, `7` Problems, `⌘K` / `Ctrl K` search, `Esc` clears a cycle view, focus or selection.

## Build from source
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
| `npm run e2e` | Build first; then Playwright opens `dist/index.html` via `file://` in Chromium, Firefox and WebKit (includes an axe-core accessibility scan of every screen in both themes) |
| `npm run stress` | Generates a 1,000-module, 50,000-file project into `test/fixtures/stress/` (once, git-ignored), builds, and checks the time, memory and freeze budgets in Chromium (see *Performance*) |

The build also writes `dist/THIRD-PARTY-NOTICES.txt`: every npm package bundled into the HTML file (main bundle, workers and CSS imports) with its license text.

### Release
1. Set the new version: `npm version 1.2.3 --no-git-tag-version`, and optionally add notes in `.github/release-notes/v1.2.3.md`. Commit both.
2. Tag and push: `git tag v1.2.3 && git push origin main v1.2.3`.

The **Release** workflow (`.github/workflows/release.yml`) then checks the tag matches `package.json`, type-checks, runs the unit tests, builds, runs the Chromium browser tests on the built file, and publishes a GitHub release with `codebuddy.html`, its `.sha256` checksum and `THIRD-PARTY-NOTICES.txt`. It also deploys the same file to GitHub Pages (the repository's *Settings → Pages → Source* must be *GitHub Actions*).

## How it works offline
- Everything is inlined into one HTML file by `vite-plugin-singlefile`; wasm is embedded with the `?base64` import plugin in `vite.config.ts`.
- Workers are classic (IIFE) inline blob workers: Chrome rejects module workers from `blob:` URLs on `file://`.
- tree-sitter parses Java and Kotlin (`.kt` and `.gradle.kts`) in a pool of workers; the main thread reads file bytes and transfers them (WebKit workers can't read `File` objects from `file://`). In Chrome/Edge a re-scan re-parses only files whose size or date changed; that cache lives in memory only. Groovy `build.gradle` files use a focused tokenizer: the available Groovy grammar mis-parsed 38 of 42 real build files.
- ELK layout runs in inline workers, one per layout so an unneeded one can be stopped (`src/app/graph/elkLayout.ts`); finished layouts are cached in memory (`src/app/graph/layout.ts`).
- The analysis worker never reads files itself: under `file://`, WebKit workers cannot read any Blob. The main thread reads files when the worker asks and transfers the bytes (`src/workers/client.ts`).

## Performance
`npm run stress` opens a generated project of 1,000 modules and 50,000 Java and Kotlin files (84 MB; `scripts/gen-synthetic.ts`, seeded, so every run gets the same project) and walks every tab, sub-tab and dialog. Budgets, checked in Chromium:

| Budget | Limit |
|---|---|
| Folder handed to the page → workspace shown | 30 s |
| Peak memory of the test browser's processes | 4 GB |
| Longest main-thread task (the page stops answering for that long) | 150 ms |

Measured on an Apple M1 (8 cores, 16 GB), headless Chromium 159 (Playwright 1.66), December 2026:

| | Before scale work (v1.0.0) | Now |
|---|---|---|
| Folder → workspace | 28.5 s | 27.5 s on a quiet machine; 30.5 s with other programs busy |
| Peak memory | 2.8 GB | 2.3–2.6 GB |
| Longest main-thread task | 6.4 s (and 0.3–0.9 s on most tab switches) | 135 ms (Cytoscape drawing a 4,000-element graph); most steps under 100 ms |
| DI tab, 1,002 containers laid out | 39 s, and the next layout waited behind it | 39 s in its own worker; leaving the tab stops it, coming back is instant once done |

The limit was 100 ms at first; it is 150 ms because the frames Cytoscape spends drawing the 4,000-element module graph take up to about 135 ms.

The stress test runs headless but on the real GPU (`--enable-gpu --use-angle=metal`); pan and zoom frames are reported but not held to the 150 ms limit. It leaves out one task the app can't touch: for `<input webkitdirectory>` (the only way a test can hand over a folder) Chromium builds the 50,000-entry file list on the page's thread before CodeBuddy sees it, about 3 s here, the same on a page with nothing but that input. Chrome and Edge users pick folders through the native dialog, which has no such step; Firefox and Safari users always go through the input. Run it on an otherwise idle machine: other heavy programs slow every step.

What keeps large projects responsive:
- Reading the folder, parsing, linking classes and the DI graph run in workers; the main thread only lists files, in slices of a few milliseconds.
- The analysis worker stays alive with the model. Class metrics, quality levels, rules and quality problems are worked out there on every filter, rule or threshold change; the views keep the last answer with an *Updating…* marker meanwhile. Saving an analysis as JSON is written there too.
- Large replies come in pieces (arrays of more than 2,000 items are sent on their own), so the page never decodes one huge message.
- Graphs are added to Cytoscape a few hundred elements per frame and fitted from the layout's own bounds; large graphs (over 1,500 elements) use the WebGL renderer and straight edges. Highlighting a selection fades the rest of a large graph a few hundred elements per frame too.
- Finished layouts are kept in memory for the session (the 30 most recent), so going back to a view or exporting it is instant. A layout no view waits for any more is stopped, by ending its worker.
- Long lists only draw what is on screen (module and DI trees) or a page at a time (100 Quality or Problems rows, 50 cycles); with more than 200 modules or libraries the ⌘K search narrows them by the typed words first and shows the first 50.
- The Code and DI graphs, their level counts and the DI visibility are worked out only while their tab (or an inspector) needs them.

## Limits
- **Graph size:** the Code and DI tabs draw at most 2,000 nodes; past that they say how many there are and ask to narrow the view (a module, a package, a container, or a focus). Module graphs are always drawn whole.
- **Memory:** a 50,000-file project needs about 2.5 GB of memory in Chromium. If a worker runs out of memory, CodeBuddy says so with tips (see *Troubleshooting*); if the whole tab runs out (Chrome's “Aw, Snap!”, Safari's “This webpage was reloaded”), the page can't catch it.
- **Folder paths:** browsers only reveal a folder's name, never where it is on disk, so evidence shows paths from the project folder down.
- **Re-scanning:** only Chrome and Edge can re-scan a folder in place; Firefox and Safari open it as a one-time upload.
- **Static reading:** Gradle is never run. Anything decided at build time (plugins that add dependencies from code, conditions on the environment) is listed under Problems instead of guessed.

## Troubleshooting
- **“Nothing to read in …” on the start screen:** the folder has no Gradle, Kotlin, Java, manifest or `gradle.properties` files CodeBuddy reads. Build output (`build/`), `.git`, `.gradle`, IDE folders and `node_modules` are skipped. Open the folder that contains `settings.gradle` or `settings.gradle.kts`.
- **“No Gradle project found in …”:** the folder has source files but no build scripts, usually because it is a module or a source folder inside the project. The screen lists what it found; *Pick another folder* opens the picker again.
- **“The browser ran out of memory”:** close other tabs and apps, turn off *Include generated code*, use a 64-bit Chrome or Edge (which can give a tab the most memory), or open a smaller part of the project (one included build's folder, for example).
- **“Something went wrong”:** an error CodeBuddy didn't expect while drawing a screen. Your files are not touched. *Copy details* copies the message, stack, CodeBuddy version and browser (nothing is sent anywhere); paste them into an issue on [GitHub](https://github.com/mrpascal1/codebuddy/issues) if you'd like it fixed. *Back to start* returns to the start screen.
- **A graph says “… are too many to draw”:** narrow it: pick a module or package for the Code tab, a container for the DI tab, or focus on a node.

## Layout
- `src/core/` — analysis, pure TypeScript, no DOM (runs in workers and in Node tests)
  - `gradle/` — Kotlin DSL and Groovy readers into one IR (`ir.ts`), the script interpreter (`script.ts`), and the project assembler (`analyze.ts`)
  - `code/` — Java and Kotlin fact extraction and name resolution
  - `di/` — Dagger / Hilt / Koin fact extraction (`extract.ts`) and the binding resolver (`resolve.ts`)
  - `graph/` — what each view shows (module, code and DI graphs; filters, variants, focus)
  - `analysis/` — cycles (iterative Tarjan), metrics, DI health checks, the architecture-rules engine and the rules file format
  - `quality/` — class metrics gathered during the code walk (`collect.ts`), levels and thresholds (`levels.ts`), coupling and inheritance between visible classes (`metrics.ts`)
  - `export/` — writers with no DOM: SVG (`svg.ts`, from a laid-out `scene.ts`), Mermaid and DOT (`graphText.ts`), CSV (`csv.ts`) and a store-only ZIP (`zip.ts`)
  - `snapshot.ts` — the saved-analysis JSON format
- `src/workers/` — analysis worker (which keeps the model for the workspace, see `src/app/analysis/session.ts`), its protocol and the chunked replies (`chunks.ts`)
- `src/app/` — React UI (shadcn/ui, Tailwind): `views/` screens, `workspace/` panels, `graph/` canvas and palette, `code/`, `di/`, `insights/` and `quality/` tabs (the quality maps use `d3-hierarchy` for layout and draw on a canvas), `about/` the About dialog (copy and links in `about/developer.ts`), `export/` the Export dialog, PNG drawing, CSV tables and the HTML report (`graph/layout.ts` and `graph/drawGraphs.ts` are shared by the views and the exports, so both draw the same graph)
- `test/` — Vitest; `test/fixtures/synthetic/` small committed projects; `test/golden/` expected models of the pinned open-source projects
- `e2e/` — Playwright file:// tests, including the axe-core scan (`a11y.spec.ts`) and the empty / no-Gradle / crash screens (`states.spec.ts`)
- `e2e-stress/` and `scripts/gen-synthetic.ts` — the 50,000-file stress test (`npm run stress`)
- `.github/` — the release workflow and per-version release notes

## License
CodeBuddy is licensed under the [GNU General Public License v3.0 only](LICENSE) (`GPL-3.0-only`). Copyright © 2026 Shahid Raza.

The released HTML file bundles open-source libraries under their own licenses (MIT, ISC, Apache-2.0, BSD, OFL-1.1 and others), listed with their full texts in `THIRD-PARTY-NOTICES.txt`, which is attached to every release.
