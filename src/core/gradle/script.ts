import type { Evidence } from '@/core/model';
import { asCall, calleeName, calleeTail, dotted, named, positional, render, strValue, type Expr, type Stmt } from './ir';

/**
 * Reads what a Gradle script (or a convention plugin body) declares, without running it.
 * The result is still unresolved: catalog aliases, project accessors and constants are kept by
 * name and resolved per module later, because a convention plugin's `libs` means the catalog of
 * whichever build applies it.
 */

export type Condition = { kind: 'withPlugin'; id: string; text: string } | { kind: 'if'; text: string };

export type PluginRef =
  | { k: 'id'; id: string }
  | { k: 'alias'; catalog: string; key: string }
  | { k: 'class'; name: string }
  | { k: 'unknown'; text: string };

export interface PluginRequest {
  ref: PluginRef;
  apply: boolean;
  version?: string;
  ev: Evidence;
  conditions: Condition[];
}

export type Notation =
  | { k: 'project'; path: string }
  | { k: 'accessor'; segments: string[] }
  | { k: 'catalogLib'; catalog: string; key: string }
  | { k: 'catalogBundle'; catalog: string; key: string }
  | { k: 'coords'; group: string; name: string; version?: string }
  | { k: 'files'; text: string }
  | { k: 'unknown'; text: string };

export interface DepDecl {
  configuration: string;
  notation: Notation;
  platform?: boolean;
  testFixtures?: boolean;
  sourceSet?: string;
  ev: Evidence;
  conditions: Condition[];
}

export interface Registration {
  name: string;
  id?: string;
  idAlias?: { catalog: string; key: string };
  implementationClass?: string;
  ev: Evidence;
}

export interface ScriptFacts {
  file: string;
  plugins: PluginRequest[];
  deps: DepDecl[];
  applyFrom: { path: string; dynamic: boolean; ev: Evidence; conditions: Condition[] }[];
  namespace?: { value: string; ev: Evidence };
  group?: string;
  buildTypes: string[];
  flavors: { name: string; dimension?: string }[];
  dimensions: string[];
  /** True when android { productFlavors { … } } contains code we cannot read (loops over enums…). */
  codeDefinedFlavors?: Evidence;
  kmpTargets: string[];
  sourceSets: string[];
  ext: Map<string, Expr>;
  registrations: Registration[];
  allprojects?: ScriptFacts;
  subprojects?: ScriptFacts;
  /** `project(":x") { … }` blocks: configuration written in this file for another project. */
  injected: { path: string; facts: ScriptFacts }[];
  /** Settings-only facts. */
  settings: SettingsFacts;
  unresolved: { message: string; ev: Evidence }[];
}

export interface SettingsFacts {
  rootName?: string;
  includes: { path: string; ev: Evidence; conditions: Condition[] }[];
  dynamicIncludes: Evidence[];
  projectDirs: { path: string; dir: string; ev: Evidence }[];
  includeBuilds: { dir: string; pluginManagement: boolean; ev: Evidence; substitutions: { module: string; project: string }[] }[];
  catalogs: { name: string; files: string[]; published?: string; ev: Evidence }[];
  typesafeAccessors: boolean;
}

export function emptyFacts(file: string): ScriptFacts {
  return {
    file,
    plugins: [],
    deps: [],
    applyFrom: [],
    buildTypes: [],
    flavors: [],
    dimensions: [],
    kmpTargets: [],
    sourceSets: [],
    ext: new Map(),
    registrations: [],
    injected: [],
    settings: { includes: [], dynamicIncludes: [], projectDirs: [], includeBuilds: [], catalogs: [], typesafeAccessors: false },
    unresolved: [],
  };
}

export interface FunctionDef {
  fn: Extract<Stmt, { k: 'fun' }>;
  file: string;
}

export interface InterpretOptions {
  /** Identifiers that name version catalogs (`libs`, plus any declared in settings). */
  catalogNames: Set<string>;
  /** Top-level / extension functions that may be called from the script, by name (convention plugin helpers). */
  functions?: Map<string, FunctionDef[]>;
}

type Mode =
  | 'top'
  | 'buildscript'
  | 'plugins'
  | 'deps'
  | 'android'
  | 'buildTypes'
  | 'flavors'
  | 'flavor'
  | 'kotlin'
  | 'sourceSets'
  | 'sourceSet'
  | 'gradlePlugin'
  | 'registrations'
  | 'registration'
  | 'versionCatalogs'
  | 'catalog'
  | 'ext'
  | 'includeBuild'
  | 'ignore';

interface Scope {
  mode: Mode;
  facts: ScriptFacts;
  conditions: Condition[];
  env: Map<string, Expr>;
  sourceSet?: string;
  pluginManagement?: boolean;
  registration?: Registration;
  flavor?: { name: string; dimension?: string };
  catalog?: SettingsFacts['catalogs'][number];
  includeBuild?: SettingsFacts['includeBuilds'][number];
  /** Names of functions being inlined, to stop recursion. */
  stack: string[];
}

const KMP_TARGETS = new Set([
  'androidTarget', 'android', 'androidLibrary', 'jvm', 'js', 'wasmJs', 'wasmWasi',
  'iosX64', 'iosArm64', 'iosSimulatorArm64', 'macosX64', 'macosArm64', 'linuxX64', 'linuxArm64', 'mingwX64',
  'tvosX64', 'tvosArm64', 'tvosSimulatorArm64', 'watchosArm32', 'watchosArm64', 'watchosX64', 'watchosSimulatorArm64',
  'watchosDeviceArm64', 'androidNativeArm32', 'androidNativeArm64', 'androidNativeX86', 'androidNativeX64',
]);

/** Kotlin scope functions and Gradle blocks whose lambda runs in the same context. */
const TRANSPARENT = new Set(['with', 'run', 'apply', 'also', 'let', 'afterEvaluate']);

const NAMED_CONTAINER_CALLS = new Set(['create', 'register', 'maybeCreate', 'getByName', 'named', 'getting', 'creating']);
const CONTAINER_BULK = new Set(['all', 'configureEach', 'matching', 'whenObjectAdded', 'forEach', 'each', 'filter']);

/** Dependency-block calls that are not configurations. */
const DEPS_NON_CONFIG = new Set(['constraints', 'components', 'modules', 'attributesSchema', 'artifactTypes', 'registerTransform', 'with', 'apply', 'run', 'also', 'let']);

const ANDROID_EXTENSIONS = /^(Application|Library|DynamicFeature|Test|Common|Base|AppExtension|LibraryExtension)|Android|^BaseExtension$/;

const PLUGIN_SHORT: Record<string, string> = {
  'kotlin-dsl': 'org.gradle.kotlin.kotlin-dsl',
};

/** Ids `kotlin("x")` expands to. */
const kotlinPlugin = (x: string) => `org.jetbrains.kotlin.${x}`;

export function interpret(stmts: Stmt[], file: string, opts: InterpretOptions, facts = emptyFacts(file)): ScriptFacts {
  const interp = new Interpreter(file, opts);
  interp.walk(stmts, { mode: 'top', facts, conditions: [], env: new Map(), stack: [] });
  return facts;
}

class Interpreter {
  /** File whose statements are being read; changes while an inlined helper function runs. */
  private current: string;

  constructor(private readonly file: string, private readonly opts: InterpretOptions) {
    this.current = file;
  }

  private ev(s: { line: number; text: string }): Evidence {
    return { file: this.current, line: s.line, text: s.text };
  }

  walk(stmts: Stmt[], scope: Scope): void {
    for (const s of stmts) {
      try {
        this.stmt(s, scope);
      } catch (e) {
        scope.facts.unresolved.push({ message: `Could not read statement: ${e instanceof Error ? e.message : String(e)}`, ev: this.ev(s) });
      }
    }
  }

  private stmt(s: Stmt, scope: Scope): void {
    switch (s.k) {
      case 'val': {
        const value = s.value ?? s.delegate;
        if (value) scope.env.set(s.name, value);
        // KMP: `val iosMain by getting { dependencies { … } }`
        if (s.delegate && (scope.mode === 'sourceSets' || scope.mode === 'kotlin')) {
          const call = asCall(s.delegate);
          const tail = call && calleeTail(call);
          if (call && (tail === 'getting' || tail === 'creating')) {
            this.addUnique(scope.facts.sourceSets, s.name);
            if (call.lambda) this.walk(call.lambda, { ...scope, mode: 'sourceSet', sourceSet: s.name });
          }
        }
        if (scope.mode === 'ext') scope.facts.ext.set(s.name, value ?? { k: 'null' });
        return;
      }
      case 'if': {
        const cond: Condition = { kind: 'if', text: s.cond };
        this.walk(s.then, { ...scope, conditions: [...scope.conditions, cond] });
        if (s.else) this.walk(s.else, { ...scope, conditions: [...scope.conditions, { kind: 'if', text: `!(${s.cond})` }] });
        return;
      }
      case 'assign':
        this.assign(s, scope);
        return;
      case 'expr':
        this.expr(s.e, s, scope);
        return;
      default:
        return;
    }
  }

  private addUnique(list: string[], v: string) {
    if (!list.includes(v)) list.push(v);
  }

  private resolveName(e: Expr, scope: Scope, depth = 0): Expr {
    if (depth < 8 && e.k === 'name' && scope.env.has(e.v)) return this.resolveName(scope.env.get(e.v)!, scope, depth + 1);
    return e;
  }

  private stringOf(e: Expr | undefined, scope: Scope): string | undefined {
    if (!e) return undefined;
    const r = this.resolveName(e, scope);
    if (r.k === 'str') return r.v;
    return undefined;
  }

  private stringsOf(e: Expr | undefined, scope: Scope): string[] {
    if (!e) return [];
    const r = this.resolveName(e, scope);
    if (r.k === 'str') return [r.v];
    if (r.k === 'list') return r.items.flatMap((x) => this.stringsOf(x, scope));
    const call = asCall(r);
    if (call && ['listOf', 'setOf', 'arrayOf', 'mutableListOf'].includes(calleeName(call) ?? '')) return call.args.flatMap((a) => this.stringsOf(a.value, scope));
    return [];
  }

  private assign(s: Extract<Stmt, { k: 'assign' }>, scope: Scope): void {
    const target = dotted(s.target);
    const facts = scope.facts;
    // project(":x").projectDir = file("dir")
    if (s.target.k === 'member' && s.target.name === 'projectDir') {
      const call = asCall(s.target.obj);
      const path = call && calleeName(call) === 'project' ? strValue(positional(call)[0]) : undefined;
      const dir = this.dirOf(s.value, scope);
      if (path && dir !== undefined) facts.settings.projectDirs.push({ path, dir, ev: this.ev(s) });
      else facts.unresolved.push({ message: 'A project directory is set with code that cannot be read statically', ev: this.ev(s) });
      return;
    }
    if (target === 'rootProject.name') {
      facts.settings.rootName = this.stringOf(s.value, scope);
      return;
    }
    if (s.target.k === 'index') {
      // ext["x"] = …, extra["x"] = …
      const base = dotted(s.target.obj);
      const key = strValue(s.target.index);
      if (key && base && /(^|\.)(ext|extra)$/.test(base)) facts.ext.set(key, s.value);
      return;
    }
    if (!target) return;
    const extMatch = /^(?:(?:rootProject|project)\.)?(?:ext|extra)\.(.+)$/.exec(target);
    if (extMatch) {
      facts.ext.set(extMatch[1]!, s.value);
      return;
    }
    switch (scope.mode) {
      case 'top':
      case 'buildscript':
        if (target === 'group' || target === 'project.group') facts.group = this.stringOf(s.value, scope) ?? facts.group;
        if (target === 'android.namespace') this.namespace(s.value, s, scope);
        return;
      case 'android':
        if (target === 'namespace') this.namespace(s.value, s, scope);
        if (target === 'flavorDimensions') for (const d of this.stringsOf(s.value, scope)) this.addUnique(facts.dimensions, d);
        return;
      case 'flavor':
        if (target === 'dimension' && scope.flavor) scope.flavor.dimension = this.stringOf(s.value, scope);
        return;
      case 'ext':
        facts.ext.set(target, s.value);
        return;
      case 'registration':
        if (scope.registration) {
          if (target === 'id') this.registrationId(s.value, scope.registration, scope);
          if (target === 'implementationClass') scope.registration.implementationClass = this.stringOf(s.value, scope);
        }
        return;
      default:
        return;
    }
  }

  private namespace(value: Expr, s: { line: number; text: string }, scope: Scope) {
    const v = this.stringOf(value, scope);
    if (v) scope.facts.namespace = { value: v, ev: this.ev(s) };
  }

  private registrationId(value: Expr, reg: Registration, scope: Scope) {
    const v = this.stringOf(value, scope);
    if (v) {
      reg.id = v;
      return;
    }
    const ref = this.catalogRef(value);
    if (ref?.section === 'plugins') reg.idAlias = { catalog: ref.catalog, key: ref.key };
  }

  /** Directory from `file("x")`, `File(rootDir, "x")`, `new File(settingsDir, 'x')` or a string. */
  private dirOf(e: Expr, scope: Scope): string | undefined {
    const r = this.resolveName(e, scope);
    if (r.k === 'str' && !r.dynamic) return r.v;
    const call = asCall(r);
    if (!call) return undefined;
    const name = calleeName(call);
    const args = positional(call);
    if (name === 'file' || name === 'rootProject.file' || name === 'settings.file') return strValue(args[0]);
    if (name === 'File' || name === 'new File' || name === 'java.io.File' || name === 'new java.io.File') {
      if (args.length === 1) return strValue(args[0]);
      const base = dotted(args[0]!);
      const sub = strValue(args[1]);
      if (sub !== undefined && (base === 'rootDir' || base === 'settingsDir' || base === 'rootProject.projectDir' || base === 'settings.rootDir')) return sub;
    }
    return undefined;
  }

  private expr(e: Expr, s: { line: number; text: string }, scope: Scope): void {
    if (scope.mode === 'plugins') {
      this.pluginStatement(e, s, scope);
      return;
    }
    const call = asCall(e);
    if (!call) return;
    switch (scope.mode) {
      case 'deps':
        this.depStatement(call, s, scope);
        return;
      case 'android':
        if (this.androidStatement(call, s, scope)) return;
        break;
      case 'buildTypes':
      case 'flavors':
        if (this.containerStatement(call, s, scope)) return;
        break;
      case 'flavor':
        if (calleeTail(call) === 'dimension' || calleeTail(call) === 'setDimension') {
          if (scope.flavor) scope.flavor.dimension = this.stringOf(positional(call)[0], scope);
          return;
        }
        break;
      case 'kotlin':
        if (this.kotlinStatement(call, s, scope)) return;
        break;
      case 'sourceSets':
      case 'sourceSet':
        if (this.sourceSetStatement(call, s, scope)) return;
        break;
      case 'gradlePlugin':
        if (calleeName(call) === 'plugins' && call.lambda) {
          this.walk(call.lambda, { ...scope, mode: 'registrations' });
          return;
        }
        break;
      case 'registrations':
        this.registrationStatement(call, s, scope);
        return;
      case 'registration': {
        const tail = calleeTail(call);
        if (tail === 'id' && scope.registration) this.registrationId(positional(call)[0] ?? { k: 'null' }, scope.registration, scope);
        if (tail === 'implementationClass' && scope.registration) scope.registration.implementationClass = this.stringOf(positional(call)[0], scope);
        return;
      }
      case 'versionCatalogs':
        this.catalogsStatement(call, s, scope);
        return;
      case 'catalog':
        if (calleeTail(call) === 'from' && scope.catalog) {
          const arg = positional(call)[0];
          const filesCall = asCall(arg);
          if (filesCall && calleeTail(filesCall) === 'files') scope.catalog.files.push(...this.stringsOf({ k: 'list', items: positional(filesCall) }, scope));
          else scope.catalog.published = this.stringOf(arg, scope) ?? (arg ? render(arg) : undefined);
        }
        return;
      case 'includeBuild':
        this.substitutionStatement(call, scope);
        return;
      case 'ext': {
        // Groovy `ext { foo 'x' }` is unusual but `set("k", v)` is common.
        const tail = calleeTail(call);
        if (tail === 'set') {
          const [k, v] = positional(call);
          const key = strValue(k);
          if (key && v) scope.facts.ext.set(key, v);
        }
        return;
      }
      case 'ignore':
        return;
      default:
        break;
    }
    this.generalStatement(call, s, scope);
  }

  /** Statements that mean the same wherever they appear in a project script. */
  private generalStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope): void {
    const name = calleeName(call) ?? '';
    const tail = calleeTail(call) ?? '';
    const facts = scope.facts;
    const lambda = call.lambda;
    const strip = name.replace(/^(target|project|this|rootProject|settings)\./, '');

    switch (strip) {
      case 'plugins':
        if (lambda) this.walk(lambda, { ...scope, mode: 'plugins' });
        return;
      case 'dependencies':
        if (lambda) this.walk(lambda, { ...scope, mode: scope.mode === 'buildscript' ? 'ignore' : 'deps' });
        return;
      case 'buildscript':
        if (lambda) this.walk(lambda, { ...scope, mode: 'buildscript' });
        return;
      case 'android':
        if (lambda) this.walk(lambda, { ...scope, mode: 'android' });
        return;
      case 'kotlin':
        if (lambda && positional(call).length === 0) this.walk(lambda, { ...scope, mode: 'kotlin' });
        return;
      case 'ext':
      case 'extra':
        if (lambda) this.walk(lambda, { ...scope, mode: 'ext' });
        return;
      case 'ext.set':
      case 'extra.set': {
        const [k, v] = positional(call);
        const key = strValue(k);
        if (key && v) facts.ext.set(key, v);
        return;
      }
      case 'gradlePlugin':
        if (lambda) this.walk(lambda, { ...scope, mode: 'gradlePlugin' });
        return;
      case 'allprojects':
      case 'subprojects':
        if (lambda) {
          const sub = strip === 'allprojects' ? (facts.allprojects ??= emptyFacts(this.file)) : (facts.subprojects ??= emptyFacts(this.file));
          this.walk(lambda, { ...scope, facts: sub, env: new Map(scope.env), mode: 'top' });
        }
        return;
      case 'project': {
        const path = this.stringOf(positional(call)[0], scope);
        if (lambda && path) {
          const sub = emptyFacts(this.file);
          facts.injected.push({ path, facts: sub });
          this.walk(lambda, { ...scope, facts: sub, env: new Map(scope.env), mode: 'top' });
        }
        return;
      }
      case 'configure':
        if (lambda && !call.typeArgs) {
          facts.unresolved.push({ message: `configure(${call.args.map((a) => render(a.value)).join(', ')}) { … } targets projects chosen in code; its contents were not attributed`, ev: this.ev(s) });
          return;
        }
        break;
      case 'pluginManagement':
        if (lambda) this.walk(lambda, { ...scope, pluginManagement: true });
        return;
      case 'dependencyResolutionManagement':
        if (lambda) this.walk(lambda, scope);
        return;
      case 'versionCatalogs':
        if (lambda) this.walk(lambda, { ...scope, mode: 'versionCatalogs' });
        return;
      case 'include':
      case 'includeFlat':
        this.include(call, s, scope);
        return;
      case 'includeBuild': {
        const arg = positional(call)[0];
        const dir = arg ? this.dirOf(arg, scope) : undefined;
        if (dir === undefined) {
          facts.unresolved.push({ message: 'An included build path is computed in code and cannot be read statically', ev: this.ev(s) });
          return;
        }
        const ib = { dir, pluginManagement: !!scope.pluginManagement, ev: this.ev(s), substitutions: [] };
        facts.settings.includeBuilds.push(ib);
        if (lambda) this.walk(lambda, { ...scope, mode: 'includeBuild', includeBuild: ib });
        return;
      }
      case 'enableFeaturePreview':
        if (strValue(positional(call)[0]) === 'TYPESAFE_PROJECT_ACCESSORS') facts.settings.typesafeAccessors = true;
        return;
      case 'repositories':
      case 'tasks.register':
      case 'tasks.named':
      case 'tasks.withType':
      case 'tasks.getByName':
      case 'task':
      case 'publishing':
      case 'signing':
        return;
    }

    // apply plugin: 'x' / apply(plugin = "x") / apply(from = "x") / apply<Plugin>() / pluginManager.apply("x")
    if (tail === 'apply' && !lambda) {
      if (this.applyCall(call, s, scope, name)) return;
    }
    if (tail === 'withPlugin' || tail === 'withId') {
      const id = this.stringOf(positional(call)[0], scope);
      if (lambda) {
        const cond: Condition = id ? { kind: 'withPlugin', id, text: `${name}("${id}")` } : { kind: 'if', text: render(call) };
        this.walk(lambda, { ...scope, conditions: [...scope.conditions, cond] });
      }
      return;
    }
    if (tail === 'withType' && /^(project\.)?plugins\.withType$/.test(name) && lambda) {
      this.walk(lambda, { ...scope, conditions: [...scope.conditions, { kind: 'if', text: `plugins.withType${call.typeArgs ?? ''}` }] });
      return;
    }
    // configure<LibraryExtension> { }, extensions.configure<ApplicationExtension> { }
    if ((tail === 'configure' || tail === 'getByType' || tail === 'findByType') && call.typeArgs && lambda) {
      const t = call.typeArgs.slice(1, -1);
      if (/KotlinMultiplatformExtension|KotlinProjectExtension|KotlinAndroidProjectExtension/.test(t)) this.walk(lambda, { ...scope, mode: 'kotlin' });
      else if (ANDROID_EXTENSIONS.test(t)) this.walk(lambda, { ...scope, mode: 'android' });
      else this.walk(lambda, scope);
      return;
    }
    // Inline helpers such as `configureKotlinAndroid(this)` from the convention build.
    const fns = this.opts.functions?.get(tail);
    if (fns && !scope.stack.includes(tail) && scope.stack.length < 12) {
      const { fn, file } = fns[0]!;
      const env = new Map(scope.env);
      const args = positional(call);
      fn.params.forEach((p, i) => {
        const a = args[i];
        if (a) env.set(p, a);
      });
      const callee = { ...scope, env, stack: [...scope.stack, tail] };
      // An extension function on an Android extension (`fun CommonExtension.configureX()`) runs in that context.
      if (fn.receiver && ANDROID_EXTENSIONS.test(fn.receiver)) callee.mode = 'android';
      const saved = this.current;
      this.current = file;
      try {
        this.walk(fn.body, callee);
      } finally {
        this.current = saved;
      }
      if (lambda) this.walk(lambda, scope);
      return;
    }
    if (lambda) {
      if (TRANSPARENT.has(tail) || TRANSPARENT.has(name)) {
        this.walk(lambda, scope);
        return;
      }
      if (CONTAINER_BULK.has(tail)) {
        this.walk(lambda, { ...scope, conditions: [...scope.conditions, { kind: 'if', text: `${name} { … }` }] });
        return;
      }
      // Unknown block: look inside for dependencies/plugins in the same context.
      this.walk(lambda, scope);
    }
  }

  private applyCall(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope, name: string): boolean {
    const facts = scope.facts;
    const plugin = named(call, 'plugin');
    const from = named(call, 'from') ?? named(call, 'script');
    if (from) {
      const r = this.resolveName(from, scope);
      let path: string | undefined;
      let dynamic = false;
      if (r.k === 'str') {
        path = r.v;
        dynamic = r.dynamic;
      } else {
        const fc = asCall(r);
        const fn = fc && calleeName(fc);
        if (fc && (fn === 'file' || fn === 'rootProject.file' || fn === 'project.file')) {
          const p = strValue(positional(fc)[0], true);
          if (p !== undefined) path = fn === 'rootProject.file' ? `$rootDir/${p}` : p;
        }
      }
      if (path !== undefined) facts.applyFrom.push({ path, dynamic, ev: this.ev(s), conditions: scope.conditions });
      else facts.unresolved.push({ message: `apply(from = …) uses a path computed in code: ${render(from)}`, ev: this.ev(s) });
      return true;
    }
    if (plugin) {
      facts.plugins.push({ ref: this.pluginRefOf(plugin, scope), apply: true, ev: this.ev(s), conditions: scope.conditions });
      return true;
    }
    if (call.typeArgs) {
      facts.plugins.push({ ref: { k: 'class', name: call.typeArgs.slice(1, -1) }, apply: true, ev: this.ev(s), conditions: scope.conditions });
      return true;
    }
    const arg = positional(call)[0];
    if (arg && (name === 'apply' || /(pluginManager|plugins)\.apply$/.test(name))) {
      facts.plugins.push({ ref: this.pluginRefOf(arg, scope), apply: true, ev: this.ev(s), conditions: scope.conditions });
      return true;
    }
    return false;
  }

  private pluginRefOf(e: Expr, scope: Scope): PluginRef {
    const r = this.resolveName(e, scope);
    if (r.k === 'str' && !r.dynamic) return { k: 'id', id: r.v };
    if (r.k === 'other' && /::class/.test(r.text)) return { k: 'class', name: r.text.replace(/::class(\.java)?$/, '').replace(/^.*\./, '') };
    const ref = this.catalogRef(r);
    if (ref?.section === 'plugins') return { k: 'alias', catalog: ref.catalog, key: ref.key };
    const d = dotted(r);
    if (d && /^[A-Z]/.test(d.split('.').at(-1) ?? '')) return { k: 'class', name: d.split('.').at(-1)! };
    return { k: 'unknown', text: render(r) };
  }

  private include(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope) {
    const facts = scope.facts;
    let any = false;
    for (const a of call.args) {
      const values = this.stringsOf(a.value, scope);
      const r = this.resolveName(a.value, scope);
      if (!values.length || (r.k === 'str' && r.dynamic)) {
        facts.settings.dynamicIncludes.push(this.ev(s));
        continue;
      }
      for (const v of values) {
        any = true;
        const path = v.startsWith(':') ? v : `:${v}`;
        facts.settings.includes.push({ path, ev: this.ev(s), conditions: scope.conditions });
      }
    }
    if (!any && !call.args.length) facts.settings.dynamicIncludes.push(this.ev(s));
  }

  // ---------- plugins { } ----------

  private pluginStatement(e: Expr, s: { line: number; text: string }, scope: Scope) {
    let apply = true;
    let version: string | undefined;
    let cur: Expr = e;
    // Peel `… version "x"` and `… apply false` (Kotlin infix and Groovy command chains look the same in the IR).
    for (;;) {
      const call = asCall(cur);
      if (call && call.fn.k === 'member' && (call.fn.name === 'version' || call.fn.name === 'apply')) {
        const arg = positional(call)[0];
        if (call.fn.name === 'apply' && arg?.k === 'bool') apply = arg.v;
        if (call.fn.name === 'version') version = strValue(arg, true);
        cur = call.fn.obj;
        continue;
      }
      break;
    }
    const ev = this.ev(s);
    const push = (ref: PluginRef) => scope.facts.plugins.push({ ref, apply, version, ev, conditions: scope.conditions });
    if (cur.k === 'name') {
      push({ k: 'id', id: PLUGIN_SHORT[cur.v] ?? cur.v });
      return;
    }
    if (cur.k === 'member') {
      // Groovy `id 'x'` without call? (not valid) / `java` / `application` handled above; dotted like `id("a").b` unusual.
      push({ k: 'unknown', text: render(cur) });
      return;
    }
    const call = asCall(cur);
    if (!call) return;
    const tail = calleeTail(call);
    const arg = positional(call)[0];
    if (tail === 'id') {
      const v = this.stringOf(arg, scope);
      if (v) push({ k: 'id', id: v });
      else if (arg) push(this.pluginRefOf(arg, scope));
    } else if (tail === 'alias') {
      if (arg) push(this.pluginRefOf(arg, scope));
    } else if (tail === 'kotlin') {
      const v = this.stringOf(arg, scope);
      if (v) push({ k: 'id', id: kotlinPlugin(v) });
    } else if (call.lambda) {
      // e.g. `plugins { if (…) { … } }` handled by stmt; other blocks ignored.
    }
  }

  // ---------- dependencies { } ----------

  private depStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope) {
    const name = calleeName(call);
    const tail = calleeTail(call);
    if (!name || !tail) return;
    if (DEPS_NON_CONFIG.has(tail)) {
      if (call.lambda && TRANSPARENT.has(tail)) this.walk(call.lambda, scope);
      return;
    }
    if (tail === 'add' && (name === 'add' || name.endsWith('dependencies.add'))) {
      const [conf, notation] = positional(call);
      const c = this.stringOf(conf, scope);
      if (c && notation) this.addDep(c, notation, s, scope);
      return;
    }
    // Helper call from a convention build (e.g. `addTestDependencies()`)
    if (this.opts.functions?.has(tail) && call.fn.k === 'name') {
      this.generalStatement(call, s, scope);
      return;
    }
    if (call.fn.k !== 'name' && call.fn.k !== 'str') return;
    const configuration = scope.sourceSet && call.fn.k === 'name' ? `${scope.sourceSet}${tail.charAt(0).toUpperCase()}${tail.slice(1)}` : tail;
    const group = named(call, 'group');
    const artifact = named(call, 'name');
    if (group || artifact) {
      const g = this.stringOf(group, scope) ?? '';
      const a = this.stringOf(artifact, scope) ?? '';
      const v = this.stringOf(named(call, 'version'), scope);
      this.pushDep(configuration, { k: 'coords', group: g, name: a, version: v }, {}, s, scope);
      return;
    }
    const pos = positional(call);
    if (!pos.length) return;
    for (const p of pos) this.addDep(configuration, p, s, scope);
  }

  private addDep(configuration: string, e: Expr, s: { line: number; text: string }, scope: Scope) {
    const flags: { platform?: boolean; testFixtures?: boolean } = {};
    for (const n of this.notations(e, scope, flags)) this.pushDep(configuration, n, flags, s, scope);
  }

  private pushDep(configuration: string, notation: Notation, flags: { platform?: boolean; testFixtures?: boolean }, s: { line: number; text: string }, scope: Scope) {
    scope.facts.deps.push({ configuration, notation, ...flags, sourceSet: scope.sourceSet, ev: this.ev(s), conditions: scope.conditions });
  }

  /** Reads a dependency notation; returns several for lists. */
  notations(e: Expr, scope: Scope, flags: { platform?: boolean; testFixtures?: boolean }, depth = 0): Notation[] {
    if (depth > 10) return [{ k: 'unknown', text: render(e) }];
    const r = this.resolveName(e, scope);
    if (r.k === 'list') return r.items.flatMap((x) => this.notations(x, scope, flags, depth + 1));
    if (r.k === 'str') return [coordsOf(r.v)];
    const call = asCall(r);
    if (call) {
      const tail = calleeTail(call) ?? '';
      const name = calleeName(call) ?? '';
      const args = positional(call);
      if (name === 'project' || name === 'rootProject.project') {
        const path = this.stringOf(named(call, 'path') ?? args[0], scope);
        if (path !== undefined) return [{ k: 'project', path }];
        const inner = args[0];
        if (inner) return this.notations(inner, scope, flags, depth + 1);
      }
      if (tail === 'platform' || tail === 'enforcedPlatform') {
        flags.platform = true;
        return args[0] ? this.notations(args[0], scope, flags, depth + 1) : [];
      }
      if (tail === 'testFixtures') {
        flags.testFixtures = true;
        return args[0] ? this.notations(args[0], scope, flags, depth + 1) : [];
      }
      if (name === 'kotlin') {
        const m = this.stringOf(args[0], scope);
        if (m) return [{ k: 'coords', group: 'org.jetbrains.kotlin', name: `kotlin-${m}`, version: this.stringOf(args[1], scope) }];
      }
      if (['files', 'fileTree', 'gradleApi', 'localGroovy', 'gradleTestKit', 'gradleKotlinDsl'].includes(tail)) return [{ k: 'files', text: render(call) }];
      if (tail === 'get' || tail === 'orElseThrow' || tail === 'asProvider' || tail === 'getOrNull') {
        if (call.fn.k === 'member') return this.notations(call.fn.obj, scope, flags, depth + 1);
      }
      if (tail === 'findLibrary' || tail === 'findBundle' || tail === 'getLibrary' || tail === 'getBundle') {
        const alias = this.stringOf(args[0], scope);
        if (alias) {
          const catalog = call.fn.k === 'member' ? catalogNameOf(call.fn.obj) : 'libs';
          return [{ k: tail.endsWith('Bundle') ? 'catalogBundle' : 'catalogLib', catalog, key: alias.replace(/[-_.]/g, '.') }];
        }
      }
      if (name === 'module' || tail === 'create') {
        const v = this.stringOf(args[0], scope);
        if (v) return [coordsOf(v)];
      }
    }
    const ref = this.catalogRef(r);
    if (ref) {
      if (ref.section === 'libraries') return [{ k: 'catalogLib', catalog: ref.catalog, key: ref.key }];
      if (ref.section === 'bundles') return [{ k: 'catalogBundle', catalog: ref.catalog, key: ref.key }];
    }
    const d = dotted(r);
    if (d?.startsWith('projects.')) return [{ k: 'accessor', segments: d.split('.').slice(1) }];
    return [{ k: 'unknown', text: render(r) }];
  }

  /** `libs.androidx.core` / `libs.bundles.x` / `libs.plugins.x` (+ `.get()`, `.asProvider()`, `.pluginId`). */
  catalogRef(e: Expr): { catalog: string; section: 'libraries' | 'bundles' | 'plugins' | 'versions'; key: string } | undefined {
    let cur = e;
    for (;;) {
      const call = asCall(cur);
      if (call && call.fn.k === 'member' && ['get', 'asProvider', 'getOrNull'].includes(call.fn.name) && call.args.length === 0) {
        cur = call.fn.obj;
        continue;
      }
      if (cur.k === 'member' && (cur.name === 'pluginId' || cur.name === 'module')) {
        cur = cur.obj;
        continue;
      }
      break;
    }
    const d = dotted(cur)?.replace(/^(rootProject|project|target)\./, '');
    if (!d) return undefined;
    const parts = d.split('.');
    const catalog = parts[0]!;
    if (!this.opts.catalogNames.has(catalog) || parts.length < 2) return undefined;
    const section = parts[1];
    if (section === 'bundles' || section === 'plugins' || section === 'versions') return { catalog, section, key: parts.slice(2).join('.') };
    return { catalog, section: 'libraries', key: parts.slice(1).join('.') };
  }

  // ---------- android { } ----------

  private androidStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope): boolean {
    const tail = calleeTail(call);
    const name = calleeName(call);
    if (tail === 'namespace' && call.fn.k === 'name') {
      this.namespace(positional(call)[0] ?? { k: 'null' }, s, scope);
      return true;
    }
    if (name === 'buildTypes' && call.lambda) {
      this.walk(call.lambda, { ...scope, mode: 'buildTypes' });
      return true;
    }
    if (name === 'productFlavors' && call.lambda) {
      this.walk(call.lambda, { ...scope, mode: 'flavors' });
      return true;
    }
    if (name === 'flavorDimensions' || name === 'flavorDimensions.add' || name === 'flavorDimensions.addAll') {
      for (const a of call.args) for (const d of this.stringsOf(a.value, scope)) this.addUnique(scope.facts.dimensions, d);
      return true;
    }
    if (name === 'sourceSets' || name === 'lint' || name === 'packaging' || name === 'packagingOptions' || name === 'signingConfigs') return true;
    return false;
  }

  /** Inside buildTypes { } / productFlavors { }. */
  private containerStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope): boolean {
    const tail = calleeTail(call) ?? '';
    let itemName: string | undefined;
    if (NAMED_CONTAINER_CALLS.has(tail)) itemName = this.stringOf(positional(call)[0], scope);
    else if (call.fn.k === 'name' && call.lambda && !CONTAINER_BULK.has(tail) && !TRANSPARENT.has(tail)) itemName = tail;
    if (itemName) {
      if (scope.mode === 'buildTypes') {
        this.addUnique(scope.facts.buildTypes, itemName);
        if (call.lambda) this.walk(call.lambda, { ...scope, mode: 'ignore' });
      } else {
        const flavor = { name: itemName } as { name: string; dimension?: string };
        if (call.lambda) this.walk(call.lambda, { ...scope, mode: 'flavor', flavor });
        const existing = scope.facts.flavors.find((f) => f.name === itemName);
        if (existing) existing.dimension ??= flavor.dimension;
        else scope.facts.flavors.push(flavor);
      }
      return true;
    }
    if (scope.mode === 'flavors' && call.lambda) {
      // Flavors created in a loop or from an enum: we cannot know their names without running the build.
      scope.facts.codeDefinedFlavors ??= this.ev(s);
      return true;
    }
    return false;
  }

  // ---------- kotlin { } (KMP) ----------

  private kotlinStatement(call: Extract<Expr, { k: 'call' }>, _s: { line: number; text: string }, scope: Scope): boolean {
    const name = calleeName(call);
    const tail = calleeTail(call) ?? '';
    if (name === 'sourceSets' && call.lambda) {
      this.walk(call.lambda, { ...scope, mode: 'sourceSets' });
      return true;
    }
    if (name === 'dependencies' && call.lambda) {
      // Kotlin 2.x top-level KMP dependencies block = commonMain.
      this.walk(call.lambda, { ...scope, mode: 'deps', sourceSet: 'commonMain' });
      this.addUnique(scope.facts.sourceSets, 'commonMain');
      return true;
    }
    const targets = new Set<string>();
    collectTargets(call, targets);
    if (targets.size) {
      for (const t of targets) this.addUnique(scope.facts.kmpTargets, t === 'androidTarget' || t === 'androidLibrary' ? 'android' : t);
      if ((tail === 'android' || tail === 'androidLibrary') && call.lambda) this.walk(call.lambda, { ...scope, mode: 'android' });
      return true;
    }
    return false;
  }

  private sourceSetStatement(call: Extract<Expr, { k: 'call' }>, _s: { line: number; text: string }, scope: Scope): boolean {
    const tail = calleeTail(call) ?? '';
    if (tail === 'dependencies' && call.lambda) {
      let ss = scope.sourceSet;
      if (call.fn.k === 'member') ss = this.sourceSetName(call.fn.obj, scope) ?? ss;
      if (ss) this.addUnique(scope.facts.sourceSets, ss);
      this.walk(call.lambda, { ...scope, mode: 'deps', sourceSet: ss });
      return true;
    }
    if (scope.mode === 'sourceSets' && call.lambda) {
      if (CONTAINER_BULK.has(tail)) return true; // all { languageSettings … }
      const ss = NAMED_CONTAINER_CALLS.has(tail) ? this.stringOf(positional(call)[0], scope) : call.fn.k === 'name' ? tail : undefined;
      if (ss) {
        this.addUnique(scope.facts.sourceSets, ss);
        this.walk(call.lambda, { ...scope, mode: 'sourceSet', sourceSet: ss });
        return true;
      }
    }
    return false;
  }

  private sourceSetName(e: Expr, scope: Scope): string | undefined {
    if (e.k === 'name') return e.v;
    const call = asCall(e);
    if (call && NAMED_CONTAINER_CALLS.has(calleeTail(call) ?? '')) return this.stringOf(positional(call)[0], scope);
    return undefined;
  }

  // ---------- gradlePlugin { plugins { register("x") { id = …; implementationClass = … } } } ----------

  private registrationStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope) {
    const tail = calleeTail(call) ?? '';
    const name = NAMED_CONTAINER_CALLS.has(tail) ? this.stringOf(positional(call)[0], scope) : call.fn.k === 'name' ? tail : undefined;
    if (!name || !call.lambda) return;
    const reg: Registration = { name, ev: this.ev(s) };
    this.walk(call.lambda, { ...scope, mode: 'registration', registration: reg });
    scope.facts.registrations.push(reg);
  }

  private catalogsStatement(call: Extract<Expr, { k: 'call' }>, s: { line: number; text: string }, scope: Scope) {
    const tail = calleeTail(call) ?? '';
    const name = NAMED_CONTAINER_CALLS.has(tail) ? this.stringOf(positional(call)[0], scope) : call.fn.k === 'name' ? tail : undefined;
    if (!name || !call.lambda) return;
    const cat = { name, files: [] as string[], ev: this.ev(s) } as SettingsFacts['catalogs'][number];
    this.walk(call.lambda, { ...scope, mode: 'catalog', catalog: cat });
    scope.facts.settings.catalogs.push(cat);
  }

  private substitutionStatement(call: Extract<Expr, { k: 'call' }>, scope: Scope) {
    if (call.lambda) {
      this.walk(call.lambda, scope);
      return;
    }
    // substitute(module("g:a")).using(project(":x"))  /  substitute module('g:a') using project(':x')
    const tail = calleeTail(call);
    if ((tail === 'using' || tail === 'with') && call.fn.k === 'member') {
      const sub = asCall(call.fn.obj);
      if (sub && calleeTail(sub) === 'substitute') {
        const mod = asCall(positional(sub)[0]);
        const proj = asCall(positional(call)[0]);
        const m = mod && this.stringOf(positional(mod)[0], scope);
        const p = proj && this.stringOf(positional(proj)[0], scope);
        if (m && p && scope.includeBuild) scope.includeBuild.substitutions.push({ module: m, project: p });
      }
    }
  }
}

function collectTargets(e: Expr, out: Set<string>, depth = 0): void {
  if (depth > 6) return;
  const call = asCall(e);
  if (!call) return;
  const tail = calleeTail(call) ?? '';
  if (call.fn.k === 'name' && KMP_TARGETS.has(tail)) out.add(tail);
  if (call.fn.k === 'member') collectTargets(call.fn.obj, out, depth + 1);
  for (const a of call.args) collectTargets(a.value, out, depth + 1);
}

function catalogNameOf(e: Expr): string {
  const call = asCall(e);
  if (call && calleeTail(call) === 'named') return strValue(positional(call)[0]) ?? 'libs';
  const d = dotted(e);
  return d?.split('.').at(-1) ?? 'libs';
}

/** `group:name[:version][:classifier][@ext]` */
export function coordsOf(v: string): Notation {
  const at = v.indexOf('@');
  const base = at === -1 ? v : v.slice(0, at);
  const parts = base.split(':');
  if (parts.length >= 2 && parts[0] && parts[1]) return { k: 'coords', group: parts[0], name: parts[1], version: parts[2] || undefined };
  return { k: 'unknown', text: JSON.stringify(v) };
}
