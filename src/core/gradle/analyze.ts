import type { FileKind } from '@/core/scan/ignore';
import type {
  AppliedPlugin,
  BuildInfo,
  Confidence,
  ConventionPlugin,
  DependencyEdge,
  Diagnostic,
  Evidence,
  Library,
  Module,
  ModuleKind,
  ProjectModel,
  ViaStep,
} from '@/core/model';
import { parseCatalog, type VersionCatalog } from './catalog';
import { parseConfiguration, variantTokens } from './config';
import { groovyToIr } from './groovyIr';
import type { Expr, Stmt } from './ir';
import { accessorName, basename, defaultProjectDir, dirname, isUnder, joinPath } from './paths';
import { coordsOf, emptyFacts, interpret, type Condition, type FunctionDef, type Notation, type PluginRef, type ScriptFacts } from './script';

export interface AnalysisFile {
  path: string;
  kind: FileKind;
  size: number;
  lastModified: number;
}

export interface GradleInput {
  /** Name of the opened folder. */
  name: string;
  files: AnalysisFile[];
  read(path: string): Promise<string>;
  /** Converts Kotlin source to the IR (tree-sitter runs wherever the caller lives). */
  parseKotlin(src: string): Stmt[];
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
}

export type GradleModel = Omit<ProjectModel, 'stats'> & { stats: { buildFilesRead: number } };

interface Build {
  info: BuildInfo;
  settings?: ScriptFacts;
  catalogs: Map<string, VersionCatalog>;
  modules: Module[];
  /** Kotlin helper functions declared in this build's sources (for convention plugins). */
  functions: Map<string, FunctionDef[]>;
}

interface Convention extends ConventionPlugin {
  facts: ScriptFacts;
}

/** Plugins whose presence implies others, for `withPlugin(…)` checks. */
const IMPLIES: Record<string, string[]> = {
  'com.android.application': ['com.android.base', 'android'],
  'com.android.library': ['com.android.base', 'android-library'],
  'com.android.dynamic-feature': ['com.android.base'],
  'com.android.test': ['com.android.base'],
  'com.android.kotlin.multiplatform.library': ['com.android.base'],
  'org.jetbrains.kotlin.android': ['kotlin-android'],
  'kotlin-android': ['org.jetbrains.kotlin.android'],
  'org.jetbrains.kotlin.jvm': ['java'],
  'java-library': ['java'],
  'kotlin-kapt': ['org.jetbrains.kotlin.kapt'],
  'org.gradle.kotlin.kotlin-dsl': ['java', 'java-gradle-plugin'],
  'java-gradle-plugin': ['java'],
  'groovy-gradle-plugin': ['java', 'groovy'],
  'org.jetbrains.kotlin.kapt': ['kotlin-kapt'],
};

const ANDROID_APP = new Set(['com.android.application', 'android']);
const ANDROID_LIB = new Set(['com.android.library', 'android-library']);

export async function analyzeGradle(input: GradleInput): Promise<GradleModel> {
  return new GradleAnalysis(input).run();
}

class GradleAnalysis {
  private readonly files = new Map<string, AnalysisFile>();
  private readonly texts = new Map<string, string>();
  private readonly irCache = new Map<string, Stmt[] | null>();
  private readonly diagnostics: Diagnostic[] = [];
  private readonly builds: Build[] = [];
  private readonly conventions = new Map<string, Convention>();
  /** Script plugins applied with `apply from`, interpreted once each. */
  private readonly scriptFacts = new Map<string, ScriptFacts | null>();
  private readonly constants = new Map<string, Expr>();
  private catalogNames = new Set(['libs']);
  private read = 0;
  private total = 0;
  private edgeSeq = 0;

  constructor(private readonly input: GradleInput) {
    for (const f of input.files) this.files.set(f.path, f);
  }

  // ---------- file access ----------

  private has(path: string) {
    return this.files.has(path);
  }

  private async text(path: string): Promise<string | undefined> {
    if (!this.files.has(path)) return undefined;
    let t = this.texts.get(path);
    if (t === undefined) {
      this.input.signal?.throwIfAborted();
      t = await this.input.read(path);
      this.texts.set(path, t);
      this.read++;
      this.input.onProgress?.(this.read, this.total);
    }
    return t;
  }

  private async ir(path: string): Promise<Stmt[] | undefined> {
    if (this.irCache.has(path)) return this.irCache.get(path) ?? undefined;
    const src = await this.text(path);
    let out: Stmt[] | null = null;
    if (src !== undefined) {
      try {
        out = path.endsWith('.kts') || path.endsWith('.kt') ? this.input.parseKotlin(src) : groovyToIr(src);
      } catch (e) {
        this.diag('warning', 'unresolved-dependency', `Could not parse ${path}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    this.irCache.set(path, out);
    return out ?? undefined;
  }

  private async facts(path: string, functions?: Build['functions']): Promise<ScriptFacts | undefined> {
    const stmts = await this.ir(path);
    if (!stmts) return undefined;
    return interpret(stmts, path, { catalogNames: this.catalogNames, functions });
  }

  private readonly diagIndex = new Map<string, Diagnostic>();

  /** Records a finding; the same finding at the same place is kept once, with every module it affects. */
  private diag(severity: Diagnostic['severity'], code: Diagnostic['code'], message: string, evidence?: Evidence, module?: string) {
    const key = `${code}|${message}|${evidence ? `${evidence.file}:${evidence.line}` : ''}`;
    let d = this.diagIndex.get(key);
    if (!d) {
      d = { severity, code, message, evidence };
      this.diagIndex.set(key, d);
      this.diagnostics.push(d);
    }
    if (module && !(d.modules ??= []).includes(module)) d.modules.push(module);
  }

  private settingsFile(dir: string): string | undefined {
    for (const n of ['settings.gradle.kts', 'settings.gradle']) {
      const p = dir ? `${dir}/${n}` : n;
      if (this.has(p)) return p;
    }
    return undefined;
  }

  private buildFile(dir: string): string | undefined {
    for (const n of ['build.gradle.kts', 'build.gradle']) {
      const p = dir ? `${dir}/${n}` : n;
      if (this.has(p)) return p;
    }
    return undefined;
  }

  // ---------- pipeline ----------

  async run(): Promise<GradleModel> {
    this.total = [...this.files.values()].filter((f) => f.kind === 'gradle-kts' || f.kind === 'gradle-groovy' || f.kind === 'version-catalog').length;
    await this.discoverBuilds();
    await this.loadCatalogs();
    await this.indexPluginBuilds();
    await this.loadConventions();
    await this.loadConstants();
    const edges: DependencyEdge[] = [];
    const facts = new Map<string, ScriptFacts>();
    for (const b of this.builds) {
      for (const m of b.modules) {
        if (!m.buildFile) continue;
        const f = await this.facts(m.buildFile);
        if (f) facts.set(m.id, f);
      }
    }
    for (const b of this.builds) {
      for (const m of b.modules) {
        this.input.signal?.throwIfAborted();
        await this.assembleModule(b, m, facts, edges);
      }
    }
    this.substituteIncludedBuilds(edges);
    const modules = this.builds.flatMap((b) => b.modules);
    for (const c of this.conventions.values()) c.appliedBy.sort();
    return {
      name: this.builds[0]?.settings?.settings.rootName ?? this.input.name,
      builds: this.builds.map((b) => b.info),
      modules,
      libraries: this.libraries(edges),
      edges,
      conventions: [...this.conventions.values()].map(({ facts: _facts, ...c }) => c),
      diagnostics: this.diagnostics,
      stats: { buildFilesRead: this.read },
    };
  }

  // ---------- builds and modules ----------

  private async discoverBuilds() {
    const queue: { dir: string; name: string; role: BuildInfo['role'] }[] = [{ dir: '', name: '', role: 'main' }];
    const seen = new Set<string>();
    if ([...this.files.keys()].some((p) => p.startsWith('buildSrc/'))) queue.push({ dir: 'buildSrc', name: 'buildSrc', role: 'buildSrc' });
    while (queue.length) {
      const { dir, name, role } = queue.shift()!;
      if (seen.has(dir)) continue;
      seen.add(dir);
      const settingsFile = this.settingsFile(dir);
      const settings = settingsFile ? await this.facts(settingsFile) : undefined;
      if (!settingsFile && role === 'main') {
        this.diag('warning', 'no-settings', 'No settings.gradle(.kts) at the top of the opened folder. Modules were found by looking for build files.');
      }
      const buildName = role === 'main' ? '' : settings?.settings.rootName ?? name;
      const build: Build = {
        info: { name: buildName, dir, role, settingsFile, catalogs: [], typesafeAccessors: !!settings?.settings.typesafeAccessors },
        settings,
        catalogs: new Map(),
        modules: [],
        functions: new Map(),
      };
      this.builds.push(build);
      this.createModules(build);
      for (const ib of settings?.settings.includeBuilds ?? []) {
        const target = joinPath(dir, ib.dir);
        if (target === undefined) {
          this.diag('warning', 'outside-folder', `Included build "${ib.dir}" is outside the opened folder, so its modules are not analysed.`, ib.ev);
          continue;
        }
        if (!this.settingsFile(target) && !this.buildFile(target)) {
          this.diag('warning', 'outside-folder', `Included build "${ib.dir}" has no build files in the opened folder.`, ib.ev);
          continue;
        }
        queue.push({ dir: target, name: basename(target), role: ib.pluginManagement ? 'plugin' : 'included' });
      }
    }
  }

  private moduleId(build: string, path: string) {
    return build ? `${build}|${path}` : path;
  }

  private createModules(build: Build) {
    const { dir, name } = build.info;
    const s = build.settings?.settings;
    const add = (path: string, moduleDir: string, declaredAt?: Evidence, discovered = false) => {
      if (build.modules.some((m) => m.path === path)) return;
      const segs = path.split(':').filter(Boolean);
      build.modules.push({
        id: this.moduleId(name, path),
        build: name,
        path,
        name: segs.at(-1) ?? (name || this.input.name),
        dir: moduleDir,
        buildFile: this.buildFile(moduleDir),
        kind: 'unknown',
        plugins: [],
        buildTypes: [],
        flavors: [],
        kmpTargets: [],
        sourceSets: [],
        declaredAt,
        discovered: discovered || undefined,
      });
    };
    add(':', dir);
    const dirs = new Map((s?.projectDirs ?? []).map((p) => [p.path, joinPath(dir, p.dir)]));
    for (const inc of s?.includes ?? []) {
      const moduleDir = dirs.get(inc.path) ?? defaultProjectDir(dir, inc.path);
      // Gradle creates the parent projects of `:a:b` too; keep them only when they have a build file.
      const segs = inc.path.split(':').filter(Boolean);
      for (let i = 1; i < segs.length; i++) {
        const parent = `:${segs.slice(0, i).join(':')}`;
        const pdir = dirs.get(parent) ?? defaultProjectDir(dir, parent);
        if (this.buildFile(pdir)) add(parent, pdir);
      }
      add(inc.path, moduleDir, inc.ev);
    }
    const dynamic = !build.settings || (s?.dynamicIncludes.length ?? 0) > 0;
    if (s?.dynamicIncludes.length) {
      for (const ev of s.dynamicIncludes) this.diag('warning', 'dynamic-settings', 'Modules are included with code that cannot be read statically. Folders with build files were added as modules.', ev);
    }
    if (dynamic) {
      const nested = new Set(['buildSrc']);
      for (const ib of s?.includeBuilds ?? []) {
        const t = joinPath(dir, ib.dir);
        if (t !== undefined) nested.add(t);
      }
      for (const p of this.files.keys()) {
        if (!/(^|\/)build\.gradle(\.kts)?$/.test(p) || !isUnder(p, dir)) continue;
        const d = dirname(p);
        if (d === dir) continue;
        const rel = dir ? d.slice(dir.length + 1) : d;
        if ([...nested].some((n) => isUnder(d, n)) || this.belongsToOtherBuild(d, dir)) continue;
        add(`:${rel.split('/').join(':')}`, d, undefined, true);
      }
    }
  }

  /** True when `d` sits inside another build (a folder with its own settings file) below `buildDir`. */
  private belongsToOtherBuild(d: string, buildDir: string): boolean {
    let cur = d;
    while (cur && cur !== buildDir) {
      if (this.settingsFile(cur)) return true;
      cur = dirname(cur);
    }
    return false;
  }

  private async loadCatalogs() {
    for (const b of this.builds) {
      const declared = b.settings?.settings.catalogs ?? [];
      for (const c of declared) {
        if (c.published) {
          this.diag('info', 'catalog-problem', `Catalog "${c.name}" comes from a published artifact (${c.published}); its aliases cannot be resolved offline.`, c.ev);
          continue;
        }
        for (const f of c.files) {
          const path = joinPath(b.info.dir, f);
          if (path === undefined || !this.has(path)) {
            this.diag('warning', 'catalog-problem', `Catalog "${c.name}" points at ${f}, which is not in the opened folder.`, c.ev);
            continue;
          }
          await this.addCatalog(b, c.name, path);
        }
      }
      // Gradle creates `libs` from gradle/libs.versions.toml automatically.
      const def = b.info.dir ? `${b.info.dir}/gradle/libs.versions.toml` : 'gradle/libs.versions.toml';
      if (!b.catalogs.has('libs') && this.has(def)) await this.addCatalog(b, 'libs', def);
      for (const name of b.catalogs.keys()) this.catalogNames.add(name);
    }
  }

  private async addCatalog(b: Build, name: string, path: string) {
    const text = await this.text(path);
    if (text === undefined) return;
    const cat = parseCatalog(name, path, text);
    for (const p of cat.problems) this.diag('warning', 'catalog-problem', p, { file: path, line: 1, text: '' });
    b.catalogs.set(name, cat);
    b.info.catalogs.push({ name, file: path });
  }

  /** Indexes Kotlin helper functions in builds that can provide plugins. */
  private async indexPluginBuilds() {
    for (const b of this.builds) {
      if (b.info.role === 'main') continue;
      for (const f of this.files.values()) {
        if (f.kind !== 'kotlin' || !isUnder(f.path, b.info.dir) || !/\/src\/main\/(kotlin|java)\//.test(f.path)) continue;
        const stmts = await this.ir(f.path);
        if (!stmts) continue;
        const add = (list: Stmt[]) => {
          for (const s of list) {
            if (s.k === 'fun') {
              const arr = b.functions.get(s.name) ?? [];
              arr.push({ fn: s, file: f.path });
              b.functions.set(s.name, arr);
            }
          }
        };
        add(stmts);
      }
    }
  }

  private async loadConventions() {
    for (const b of this.builds) {
      if (b.info.role === 'main') continue;
      // Precompiled script plugins: src/main/kotlin/**/x.gradle.kts and src/main/groovy/**/x.gradle
      for (const f of this.files.values()) {
        if (!isUnder(f.path, b.info.dir)) continue;
        const m = /\/src\/main\/(kotlin|groovy|java)\/(?:.*\/)?([^/]+)\.gradle(\.kts)?$/.exec(f.path);
        if (!m) continue;
        const stmts = await this.ir(f.path);
        if (!stmts) continue;
        const pkg = stmts.find((s): s is Extract<Stmt, { k: 'package' }> => s.k === 'package')?.name;
        const id = pkg ? `${pkg}.${m[2]}` : m[2]!;
        const facts = interpret(stmts, f.path, { catalogNames: this.catalogNames, functions: b.functions });
        this.addConvention({ id, build: b.info.name, kind: 'precompiled-script', file: f.path, appliedBy: [], facts });
      }
      // Binary plugins registered with gradlePlugin { plugins { register(…) } }
      for (const m of b.modules) {
        if (!m.buildFile) continue;
        const facts = await this.facts(m.buildFile);
        for (const reg of facts?.registrations ?? []) {
          let id = reg.id;
          if (!id && reg.idAlias) id = this.catalogFor(b, reg.idAlias.catalog)?.plugins.get(reg.idAlias.key)?.id;
          if (!id) {
            this.diag('warning', 'convention-not-found', `Plugin "${reg.name}" is registered with an id that cannot be read statically.`, reg.ev);
            continue;
          }
          const cls = reg.implementationClass;
          const found = cls ? await this.findClass(b, cls) : undefined;
          if (!found) {
            this.diag('warning', 'convention-not-found', `Plugin "${id}": class ${cls ?? '(none)'} was not found in Kotlin sources of ${b.info.name || 'the build'}.`, reg.ev);
            this.addConvention({ id, build: b.info.name, kind: 'binary', file: reg.ev.file, className: cls, registeredAt: reg.ev, appliedBy: [], facts: emptyFacts(reg.ev.file) });
            continue;
          }
          const applyFn = found.cls.body.find((s): s is Extract<Stmt, { k: 'fun' }> => s.k === 'fun' && s.name === 'apply');
          const facts2 = interpret(applyFn?.body ?? [], found.file, { catalogNames: this.catalogNames, functions: b.functions });
          this.addConvention({ id, build: b.info.name, kind: 'binary', file: found.file, className: cls, registeredAt: reg.ev, appliedBy: [], facts: facts2 });
        }
      }
    }
  }

  private addConvention(c: Convention) {
    if (!this.conventions.has(c.id)) this.conventions.set(c.id, c);
  }

  private async findClass(b: Build, className: string): Promise<{ file: string; cls: Extract<Stmt, { k: 'class' }> } | undefined> {
    const simple = className.split('.').at(-1)!;
    const pkg = className.includes('.') ? className.slice(0, className.lastIndexOf('.')) : undefined;
    for (const f of this.files.values()) {
      if (f.kind !== 'kotlin' || !isUnder(f.path, b.info.dir) || !f.path.endsWith('.kt')) continue;
      const stmts = await this.ir(f.path);
      if (!stmts) continue;
      const filePkg = stmts.find((s): s is Extract<Stmt, { k: 'package' }> => s.k === 'package')?.name;
      if (pkg !== undefined && (filePkg ?? '') !== pkg) continue;
      const cls = stmts.find((s): s is Extract<Stmt, { k: 'class' }> => s.k === 'class' && s.name === simple);
      if (cls) return { file: f.path, cls };
    }
    return undefined;
  }

  /** Constants from buildSrc/build-logic Kotlin objects and `ext` properties of the root project. */
  private async loadConstants() {
    for (const b of this.builds) {
      if (b.info.role === 'main') continue;
      for (const f of this.files.values()) {
        if (f.kind !== 'kotlin' || !isUnder(f.path, b.info.dir) || !f.path.endsWith('.kt')) continue;
        const stmts = await this.ir(f.path);
        if (!stmts) continue;
        const visit = (list: Stmt[], prefix: string) => {
          for (const s of list) {
            if (s.k === 'val' && s.value) this.constants.set(prefix + s.name, s.value);
            if (s.k === 'class' && s.object) visit(s.body, `${prefix}${s.name === 'Companion' ? '' : `${s.name}.`}`);
          }
        };
        visit(stmts, '');
      }
    }
    const root = this.builds[0]?.modules.find((m) => m.path === ':');
    if (root?.buildFile) {
      const f = await this.facts(root.buildFile);
      for (const [k, v] of f?.ext ?? []) this.constants.set(k, v);
      for (const [k, v] of f?.allprojects?.ext ?? []) this.constants.set(k, v);
    }
  }

  private catalogFor(b: Build, name: string): VersionCatalog | undefined {
    return b.catalogs.get(name) ?? this.builds[0]?.catalogs.get(name);
  }

  // ---------- per-module assembly ----------

  private async assembleModule(b: Build, m: Module, allFacts: Map<string, ScriptFacts>, edges: DependencyEdge[]) {
    type Contribution = { facts: ScriptFacts; via: ViaStep[]; conditions: Condition[] };
    const contributions: Contribution[] = [];
    const own = allFacts.get(m.id);
    if (own) contributions.push({ facts: own, via: [], conditions: [] });
    // Configuration injected by ancestors: allprojects / subprojects / project(":x") { }
    for (const anc of b.modules) {
      const af = allFacts.get(anc.id);
      if (!af) continue;
      const isAncestor = anc.path === ':' || m.path.startsWith(`${anc.path}:`);
      if (isAncestor && af.allprojects) contributions.push({ facts: af.allprojects, via: [{ kind: 'allprojects', name: anc.buildFile ?? anc.path }], conditions: [] });
      if (isAncestor && af.subprojects && anc.id !== m.id) contributions.push({ facts: af.subprojects, via: [{ kind: 'subprojects', name: anc.buildFile ?? anc.path }], conditions: [] });
      for (const inj of af.injected) {
        if (inj.path === m.path && anc.id !== m.id) contributions.push({ facts: inj.facts, via: [{ kind: 'allprojects', name: anc.buildFile ?? anc.path }], conditions: [] });
      }
    }
    if (own?.allprojects && m.path !== ':') contributions.push({ facts: own.allprojects, via: [{ kind: 'allprojects', name: m.buildFile ?? m.path }], conditions: [] });

    // Expand script plugins and convention plugins (breadth-first, each at most once per module).
    type PluginHit = { id: string; ev: Evidence; via: ViaStep[]; conditions: Condition[] };
    const plugins: PluginHit[] = [];
    const appliedConventions = new Set<string>();
    const appliedScripts = new Set<string>();
    for (let i = 0; i < contributions.length; i++) {
      const c = contributions[i]!;
      for (const req of c.facts.plugins) {
        if (!req.apply) continue;
        const id = this.pluginId(b, req.ref, m, req.ev);
        if (!id) continue;
        const conditions = [...c.conditions, ...req.conditions];
        plugins.push({ id, ev: req.ev, via: c.via, conditions });
        const conv = this.conventions.get(id);
        if (conv && !appliedConventions.has(id)) {
          appliedConventions.add(id);
          contributions.push({ facts: conv.facts, via: [...c.via, { kind: 'convention', name: id, evidence: req.ev }], conditions });
        }
      }
      for (const ap of c.facts.applyFrom) {
        const path = this.resolveScriptPath(ap.path, b, m);
        if (!path) {
          this.diag('warning', 'script-not-found', `apply from "${ap.path}" could not be found in the opened folder.`, ap.ev, m.id);
          continue;
        }
        if (appliedScripts.has(path)) continue;
        appliedScripts.add(path);
        const sf = await this.scriptPluginFacts(path);
        if (sf) contributions.push({ facts: sf, via: [...c.via, { kind: 'script', name: path, evidence: ap.ev }], conditions: [...c.conditions, ...ap.conditions] });
      }
    }

    // Which plugins end up applied: `withPlugin` conditions need a fixpoint.
    const applied = new Set<string>();
    const satisfied = (conds: Condition[]) => conds.every((cd) => cd.kind !== 'withPlugin' || applied.has(cd.id));
    for (let round = 0; round < 6; round++) {
      const before = applied.size;
      for (const p of plugins) {
        if (!satisfied(p.conditions)) continue;
        applied.add(p.id);
        for (const x of IMPLIES[p.id] ?? []) applied.add(x);
      }
      if (applied.size === before) break;
    }
    const seenPlugin = new Set<string>();
    for (const p of plugins) {
      if (!satisfied(p.conditions) || seenPlugin.has(p.id)) continue;
      seenPlugin.add(p.id);
      const plugin: AppliedPlugin = { id: p.id, evidence: p.ev, confidence: confidenceOf(p.conditions) };
      if (p.via.length) plugin.via = p.via;
      m.plugins.push(plugin);
      const conv = this.conventions.get(p.id);
      if (conv && !conv.appliedBy.includes(m.id)) conv.appliedBy.push(m.id);
    }
    m.kind = kindOf(applied, m);

    // Android / KMP facts.
    for (const c of contributions) {
      if (!satisfied(c.conditions)) continue;
      const f = c.facts;
      if (f.namespace && !m.namespace) m.namespace = f.namespace.value;
      if (f.group && !m.group) m.group = f.group;
      for (const t of f.buildTypes) if (!m.buildTypes.includes(t)) m.buildTypes.push(t);
      for (const fl of f.flavors) if (!m.flavors.some((x) => x.name === fl.name)) m.flavors.push({ ...fl });
      for (const t of f.kmpTargets) if (!m.kmpTargets.includes(t)) m.kmpTargets.push(t);
      for (const s of f.sourceSets) if (!m.sourceSets.includes(s)) m.sourceSets.push(s);
      if (f.codeDefinedFlavors) {
        this.diag('info', 'code-defined-variants', 'Product flavors are created in code, so their names were taken from configuration names such as testDemoImplementation.', f.codeDefinedFlavors, m.id);
      }
      for (const u of f.unresolved) this.diag('info', 'conditional-logic', u.message, u.ev, m.id);
    }
    const isAndroid = applied.has('com.android.base');
    if (isAndroid) for (const t of ['debug', 'release']) if (!m.buildTypes.includes(t)) m.buildTypes.unshift(t);

    // Dependencies.
    const kmp = m.kind === 'kmp';
    const known = [...m.buildTypes, ...m.flavors.map((f) => f.name)];
    for (const c of contributions) {
      for (const d of c.facts.deps) {
        const conditions = [...c.conditions, ...d.conditions];
        if (!satisfied(conditions)) continue;
        const config = parseConfiguration(d.configuration, kmp || !!d.sourceSet);
        if (d.sourceSet) config.sourceSet = d.sourceSet;
        const base: Omit<DependencyEdge, 'id' | 'to' | 'target' | 'notation'> = {
          from: m.id,
          configuration: d.configuration,
          config,
          evidence: d.ev,
          confidence: confidenceOf(conditions),
        };
        if (config.variant) base.variantTokens = variantTokens(config.variant, known);
        if (d.platform) base.platform = true;
        if (d.testFixtures) base.testFixtures = true;
        const conds = conditions.filter((x) => x.kind === 'if').map((x) => x.text);
        if (conds.length) base.conditions = conds;
        if (c.via.length) base.via = c.via;
        for (const r of this.resolveNotation(b, m, d.notation, d.ev)) {
          const edge: DependencyEdge = { ...base, id: `e${++this.edgeSeq}`, to: r.to, target: r.target, notation: r.notation };
          if (r.version) edge.version = r.version;
          if (r.via) edge.via = [...(edge.via ?? []), r.via];
          if (r.confidence === 'inferred') edge.confidence = 'inferred';
          edges.push(edge);
        }
      }
    }
  }

  private pluginId(b: Build, ref: PluginRef, m: Module, ev: Evidence): string | undefined {
    switch (ref.k) {
      case 'id':
        return ref.id;
      case 'alias': {
        const p = this.catalogFor(b, ref.catalog)?.plugins.get(ref.key);
        if (!p) this.diag('warning', 'unknown-plugin-alias', `Plugin alias ${ref.catalog}.plugins.${ref.key} is not in the version catalog.`, ev, m.id);
        return p?.id;
      }
      case 'class': {
        for (const c of this.conventions.values()) if (c.className && c.className.split('.').at(-1) === ref.name) return c.id;
        return undefined;
      }
      case 'unknown':
        this.diag('info', 'unknown-plugin-alias', `Plugin reference "${ref.text}" could not be resolved.`, ev, m.id);
        return undefined;
    }
  }

  private resolveScriptPath(raw: string, b: Build, m: Module): string | undefined {
    if (/^https?:/.test(raw)) return undefined;
    const rootDir = b.info.dir;
    let p = raw
      .replace(/^\$\{?(rootDir|rootProject\.rootDir|rootProject\.projectDir|project\.rootDir|settingsDir)\}?\/?/, '\0ROOT/')
      .replace(/^\$\{?(projectDir|project\.projectDir)\}?\/?/, '');
    if (p.startsWith('\0ROOT/')) return joinPath(rootDir, p.slice(6));
    if (/\$/.test(p)) return undefined;
    p = joinPath(m.dir, p) ?? '';
    return this.has(p) ? p : undefined;
  }

  private async scriptPluginFacts(path: string): Promise<ScriptFacts | undefined> {
    if (this.scriptFacts.has(path)) return this.scriptFacts.get(path) ?? undefined;
    const f = await this.facts(path);
    this.scriptFacts.set(path, f ?? null);
    return f;
  }

  private resolveNotation(
    b: Build,
    m: Module,
    n: Notation,
    ev: Evidence,
  ): { to: string; target: DependencyEdge['target']; notation: string; version?: string; via?: ViaStep; confidence?: Confidence }[] {
    switch (n.k) {
      case 'project': {
        const path = n.path.startsWith(':') ? n.path : `:${n.path}`;
        const target = b.modules.find((x) => x.path === path);
        if (target) return [{ to: target.id, target: 'module', notation: `project("${n.path}")` }];
        this.diag('error', 'missing-project', `project("${n.path}") is not included in settings.`, ev, m.id);
        return [{ to: n.path, target: 'unresolved', notation: `project("${n.path}")` }];
      }
      case 'accessor': {
        const key = n.segments.join('.');
        const target = b.modules.find((x) => x.path !== ':' && x.path.split(':').filter(Boolean).map(accessorName).join('.') === key);
        if (target) return [{ to: target.id, target: 'module', notation: `projects.${key}` }];
        this.diag('error', 'missing-project', `projects.${key} matches no included project.`, ev, m.id);
        return [{ to: `projects.${key}`, target: 'unresolved', notation: `projects.${key}` }];
      }
      case 'catalogLib': {
        const lib = this.catalogFor(b, n.catalog)?.libraries.get(n.key);
        if (!lib) {
          this.diag('error', 'unknown-catalog-alias', `${n.catalog}.${n.key} is not in the version catalog.`, ev, m.id);
          return [{ to: `${n.catalog}.${n.key}`, target: 'unresolved', notation: `${n.catalog}.${n.key}` }];
        }
        return [{ to: `${lib.group}:${lib.name}`, target: 'library', notation: `${n.catalog}.${n.key}`, version: lib.version }];
      }
      case 'catalogBundle': {
        const cat = this.catalogFor(b, n.catalog);
        const bundle = cat?.bundles.get(n.key);
        if (!cat || !bundle) {
          this.diag('error', 'unknown-catalog-alias', `${n.catalog}.bundles.${n.key} is not in the version catalog.`, ev, m.id);
          return [{ to: `${n.catalog}.bundles.${n.key}`, target: 'unresolved', notation: `${n.catalog}.bundles.${n.key}` }];
        }
        return bundle.libraries.flatMap((key) => {
          const lib = cat.libraries.get(key);
          if (!lib) return [];
          return [{ to: `${lib.group}:${lib.name}`, target: 'library' as const, notation: `${n.catalog}.bundles.${n.key}`, version: lib.version, via: { kind: 'bundle' as const, name: `${n.catalog}.bundles.${n.key}` } }];
        });
      }
      case 'coords': {
        const version = n.version === undefined ? undefined : this.interpolate(n.version);
        return [{ to: `${n.group}:${n.name}`, target: 'library', notation: `${n.group}:${n.name}${n.version ? `:${n.version}` : ''}`, version }];
      }
      case 'files':
        return [];
      case 'unknown': {
        const resolved = this.resolveConstant(n.text);
        if (resolved) return resolved;
        this.diag('warning', 'unresolved-dependency', `Dependency "${n.text}" could not be resolved without running Gradle.`, ev, m.id);
        return [{ to: n.text, target: 'unresolved', notation: n.text, confidence: 'inferred' }];
      }
    }
  }

  /** `Deps.AndroidX.core`, `deps.androidx.core`, `rootProject.ext.deps["x"]` → coordinates via constants. */
  private resolveConstant(text: string) {
    const path = text
      .replace(/\[\s*"([^"]+)"\s*\]|\[\s*'([^']+)'\s*\]/g, (_, a: string | undefined, b2: string | undefined) => `.${a ?? b2}`)
      .replace(/^(rootProject\.|project\.)?(ext\.|extra\.)?/, '');
    if (!/^[\w$.]+$/.test(path)) return undefined;
    const parts = path.split('.');
    for (let i = parts.length; i > 0; i--) {
      let v: Expr | undefined = this.constants.get(parts.slice(0, i).join('.'));
      if (!v) continue;
      for (const key of parts.slice(i)) {
        if (v?.k !== 'map') {
          v = undefined;
          break;
        }
        v = v.entries.find((e) => e.key === key)?.value;
      }
      if (!v) continue;
      const strs = v.k === 'str' ? [v.v] : v.k === 'list' ? v.items.filter((x): x is Extract<Expr, { k: 'str' }> => x.k === 'str').map((x) => x.v) : [];
      const out = strs
        .map((s) => coordsOf(this.interpolate(s)))
        .filter((c): c is Extract<Notation, { k: 'coords' }> => c.k === 'coords')
        .map((c) => ({ to: `${c.group}:${c.name}`, target: 'library' as const, notation: text, version: c.version }));
      if (out.length) return out;
    }
    return undefined;
  }

  private interpolate(s: string): string {
    return s.replace(/\$\{([\w.]+)\}|\$([A-Za-z_][\w]*)/g, (all, a: string | undefined, b2: string | undefined) => {
      const v = this.constants.get((a ?? b2)!);
      return v?.k === 'str' ? v.v : all;
    });
  }

  /** Composite builds: `group:name` coordinates that match a project of an included build point at that project. */
  private substituteIncludedBuilds(edges: DependencyEdge[]) {
    const byCoord = new Map<string, Module>();
    for (const b of this.builds) {
      if (b.info.role !== 'included') continue;
      const rootGroup = b.modules.find((x) => x.path === ':')?.group;
      for (const m of b.modules) {
        const group = m.group ?? rootGroup;
        if (group) byCoord.set(`${group}:${m.name}`, m);
      }
      for (const ib of this.builds[0]?.settings?.settings.includeBuilds ?? []) {
        if (joinPath('', ib.dir) !== b.info.dir) continue;
        for (const s of ib.substitutions) {
          const target = b.modules.find((x) => x.path === s.project);
          const [g, a] = s.module.split(':');
          if (target && g && a) byCoord.set(`${g}:${a}`, target);
        }
      }
    }
    if (!byCoord.size) return;
    for (const e of edges) {
      if (e.target !== 'library') continue;
      const m = byCoord.get(e.to);
      if (!m) continue;
      e.via = [...(e.via ?? []), { kind: 'substitution', name: e.to }];
      e.to = m.id;
      e.target = 'module';
    }
  }

  private libraries(edges: DependencyEdge[]): Library[] {
    const libs = new Map<string, Library>();
    const get = (id: string) => {
      let l = libs.get(id);
      if (!l) {
        const [group = '', name = ''] = id.split(':');
        l = { id, group, name, versions: [], aliases: [] };
        libs.set(id, l);
      }
      return l;
    };
    for (const e of edges) {
      if (e.target !== 'library') continue;
      const l = get(e.to);
      if (e.version && !l.versions.includes(e.version)) l.versions.push(e.version);
      if (/^\w+\.(?!bundles\.)/.test(e.notation) && !e.notation.includes(':') && !l.aliases.includes(e.notation)) l.aliases.push(e.notation);
    }
    return [...libs.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
}

function confidenceOf(conds: Condition[]): Confidence {
  return conds.some((c) => c.kind === 'if') ? 'inferred' : 'exact';
}

function kindOf(applied: Set<string>, m: Module): ModuleKind {
  if ([...applied].some((p) => ANDROID_APP.has(p))) return 'app';
  if (applied.has('com.android.dynamic-feature')) return 'dynamic-feature';
  if (applied.has('com.android.test')) return 'android-test';
  if (applied.has('org.jetbrains.kotlin.multiplatform') || applied.has('com.android.kotlin.multiplatform.library')) return 'kmp';
  if ([...applied].some((p) => ANDROID_LIB.has(p))) return 'android-library';
  if (applied.has('java') || applied.has('java-library') || applied.has('org.jetbrains.kotlin.jvm') || applied.has('kotlin')) return 'jvm';
  if (m.path === ':') return 'root';
  return 'unknown';
}
