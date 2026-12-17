import type { FileFacts } from '@/core/code/facts';
import type { CodeModel } from '@/core/code/model';
import type { ProjectModel } from '@/core/model';
import type { DiAnn, DiClassFacts, DiParam, DiType, KoinDef, KoinGet } from './facts';
import type { BindingKind, ContainerLinkKind, DiBinding, DiContainer, DiFramework, DiModel, DiNeed } from './model';

/** The parts of the project model DI resolution needs. */
export type DiModelInput = Pick<ProjectModel, 'modules' | 'edges' | 'builds'>;

/** Hilt's components and the one each sits under. */
export const HILT_PARENT: Record<string, string | undefined> = {
  SingletonComponent: undefined,
  ActivityRetainedComponent: 'SingletonComponent',
  ViewModelComponent: 'ActivityRetainedComponent',
  ActivityComponent: 'ActivityRetainedComponent',
  FragmentComponent: 'ActivityComponent',
  ViewComponent: 'ActivityComponent',
  ViewWithFragmentComponent: 'FragmentComponent',
  ServiceComponent: 'SingletonComponent',
};

/** Deprecated names still found in older code. */
const HILT_ALIASES: Record<string, string> = { ApplicationComponent: 'SingletonComponent' };

export const HILT_SCOPE_COMPONENT: Record<string, string> = {
  Singleton: 'SingletonComponent',
  ActivityRetainedScoped: 'ActivityRetainedComponent',
  ViewModelScoped: 'ViewModelComponent',
  ActivityScoped: 'ActivityComponent',
  FragmentScoped: 'FragmentComponent',
  ViewScoped: 'ViewComponent',
  ServiceScoped: 'ServiceComponent',
};

const BUILTIN_SCOPES = new Set([...Object.keys(HILT_SCOPE_COMPONENT), 'Reusable']);

/** Annotation names only Dagger / Hilt use (when the import can't tell). */
const DAGGER_ONLY = new Set([
  'Provides', 'Binds', 'BindsInstance', 'BindsOptionalOf', 'Multibinds', 'IntoSet', 'IntoMap', 'ElementsIntoSet', 'InstallIn',
  'TestInstallIn', 'Component', 'Subcomponent', 'Component.Factory', 'Component.Builder', 'Subcomponent.Factory',
  'Subcomponent.Builder', 'HiltViewModel', 'AndroidEntryPoint', 'HiltAndroidApp', 'EntryPoint', 'AssistedInject',
  'AssistedFactory', 'Assisted', 'DefineComponent', 'HiltWorker', 'Reusable', 'ApplicationContext', 'ActivityContext',
  'ActivityScoped', 'ActivityRetainedScoped', 'ViewModelScoped', 'FragmentScoped', 'ViewScoped', 'ServiceScoped', 'StringKey',
  'IntKey', 'LongKey', 'ClassKey', 'MapKey', 'HiltAndroidTest', 'UninstallModules', 'BindValue',
]);
/** Annotation names only Koin uses. */
const KOIN_ONLY = new Set(['Single', 'KoinViewModel', 'KoinWorker', 'ComponentScan', 'Configuration', 'InjectedParam', 'KoinApplication', 'Scoped', 'Property', 'ScopeId']);

/** Types Hilt provides without a binding in the project (by fully-qualified name). */
const HILT_BUILTINS = new Set([
  'android.content.Context', 'android.app.Application', 'android.app.Activity', 'androidx.activity.ComponentActivity',
  'androidx.fragment.app.FragmentActivity', 'androidx.appcompat.app.AppCompatActivity', 'androidx.fragment.app.Fragment',
  'android.view.View', 'android.app.Service', 'androidx.lifecycle.SavedStateHandle', 'dagger.hilt.android.ViewModelLifecycle',
  'dagger.hilt.android.ActivityRetainedLifecycle', 'androidx.hilt.work.HiltWorkerFactory', 'androidx.work.WorkerParameters',
]);
/** Types Koin provides itself (`androidContext()`, view-model and worker plumbing). */
const KOIN_BUILTINS = new Set([
  'android.content.Context', 'android.app.Application', 'androidx.lifecycle.SavedStateHandle', 'org.koin.core.scope.Scope',
  'org.koin.core.parameter.ParametersHolder', 'androidx.work.WorkerParameters', 'org.koin.core.Koin',
]);

/** `Provider<T>`, `Lazy<T>` and friends: the need is for T. */
const WRAPPERS: Record<string, string> = {
  'javax.inject.Provider': 'Provider',
  'jakarta.inject.Provider': 'Provider',
  'dagger.internal.Provider': 'Provider',
  'dagger.Lazy': 'Lazy',
};

const CANON: Record<string, string> = {
  Set: 'Set', MutableSet: 'Set', 'kotlin.collections.Set': 'Set', 'kotlin.collections.MutableSet': 'Set', 'java.util.Set': 'Set',
  Map: 'Map', MutableMap: 'Map', 'kotlin.collections.Map': 'Map', 'kotlin.collections.MutableMap': 'Map', 'java.util.Map': 'Map',
  List: 'List', MutableList: 'List', 'kotlin.collections.List': 'List', 'java.util.List': 'List',
  Collection: 'Collection', 'java.util.Collection': 'Collection', 'kotlin.collections.Collection': 'Collection',
  'java.util.Optional': 'Optional', 'com.google.common.base.Optional': 'Optional',
  Class: 'Class', 'java.lang.Class': 'Class', KClass: 'Class', 'kotlin.reflect.KClass': 'Class',
  int: 'Int', Integer: 'Int', 'java.lang.Integer': 'Int', long: 'Long', Long: 'Long', 'java.lang.Long': 'Long',
  boolean: 'Boolean', 'java.lang.Boolean': 'Boolean', double: 'Double', 'java.lang.Double': 'Double', float: 'Float',
  'java.lang.Float': 'Float', short: 'Short', 'java.lang.Short': 'Short', byte: 'Byte', 'java.lang.Byte': 'Byte', char: 'Char',
  Character: 'Char', 'java.lang.Character': 'Char', 'java.lang.String': 'String', 'java.lang.Object': 'Any', Object: 'Any',
};
/** Names Kotlin and Java files see without an import. */
const DEFAULT_NAMES = new Set([
  'String', 'Int', 'Long', 'Boolean', 'Double', 'Float', 'Short', 'Byte', 'Char', 'Any', 'Unit', 'Nothing', 'Array', 'Pair', 'Triple',
  'Lazy', 'Function', 'List', 'MutableList', 'Set', 'MutableSet', 'Map', 'MutableMap', 'Collection', 'Iterable', 'Sequence', 'Result',
  'Comparable', 'Comparator', 'Number', 'CharSequence', 'Throwable', 'Exception', 'Object', 'Integer', 'Character', 'Class', 'Void',
  'Runnable', 'Thread', 'System', 'Math', 'Enum', 'Record', 'Iterator', 'StringBuilder', 'ArrayList', 'HashMap', 'HashSet',
  'IntArray', 'LongArray', 'ByteArray', 'BooleanArray', 'FloatArray', 'DoubleArray', 'CharArray', 'ShortArray', 'Regex',
  'IntRange', 'LongRange', 'AutoCloseable', 'Cloneable', 'Deprecated', 'Suppress',
]);

/** Kotlin and Java names every file sees; kept short in keys. */
const LANG_NAMES = new Set(['String', 'Int', 'Long', 'Boolean', 'Double', 'Float', 'Short', 'Byte', 'Char', 'Any', 'Unit', 'Array', 'Pair', 'Triple', 'Lazy', 'Function']);

interface Cx {
  f: FileFacts;
  fi: number;
  /** Decl the name is written in (for nested-class lookups), -1 at file level. */
  decl: number;
}

interface RAnn {
  /** Without package: `Module`, `Component.Factory`. */
  local: string;
  fqn: string;
  fw: DiFramework | 'jsr' | 'either' | 'other';
  ann: DiAnn;
}

interface Canon {
  key: string;
  display: string;
  /** Fully-qualified head when it could be resolved. */
  fqn?: string;
  /** The head is a class of the project. */
  project: boolean;
}

interface PendingNeed {
  binding: number;
  type: DiType;
  cx: Cx;
  qualifier?: string;
  name?: string;
  line: number;
  textCx: Cx;
}

const localName = (name: string) => {
  const segs = name.split('.');
  const i = segs.findIndex((s) => /^[A-Z]/.test(s));
  return i < 0 ? name : segs.slice(i).join('.');
};

/** `com.x.Outer.Inner` → `Outer.Inner`. */
const shortName = (fqn: string) => localName(fqn);

/**
 * Builds the DI graph from every file's DI facts: containers (Hilt components, Dagger components and modules, Koin
 * modules and applications), provider bindings and injection sites, then matches every need to the bindings that
 * provide its key. Resolution is project-wide per framework; which component can see which binding is checked later.
 */
export function resolveDi(model: DiModelInput, all: FileFacts[], code: CodeModel): DiModel {
  const t0 = performance.now();
  // Build logic (convention plugins, buildSrc) uses Gradle's own @Inject, which is not app DI.
  const roles0 = new Map(model.builds.map((b) => [b.name, b.role]));
  const buildLogic = new Set(model.modules.filter((m) => roles0.get(m.build) === 'plugin' || roles0.get(m.build) === 'buildSrc').map((m) => m.id));
  const fileOf = new Map<string, number>();
  code.files.forEach((f, i) => !buildLogic.has(f.module) && fileOf.set(f.path, i));
  const classAt = new Map<string, number>();
  code.classes.forEach((c, i) => c.file >= 0 && classAt.set(`${c.file}|${c.fqn}`, i));

  /** Files that are in the code model, with the class index of every decl. */
  const files: { f: FileFacts; fi: number; declClass: number[] }[] = [];
  const allFqns = new Set<string>();
  const declsByFqn = new Map<string, { file: number; decl: number }[]>();
  for (const f of all) {
    const fi = fileOf.get(f.path);
    if (fi === undefined) continue;
    const k = files.length;
    const declClass = f.decls.map((_, i) => {
      let top = i;
      while (f.decls[top]!.outer >= 0) top = f.decls[top]!.outer;
      return classAt.get(`${fi}|${f.decls[top]!.fqn}`) ?? -1;
    });
    files.push({ f, fi, declClass });
    f.decls.forEach((d, i) => {
      allFqns.add(d.fqn);
      const l = declsByFqn.get(d.fqn);
      if (l) l.push({ file: k, decl: i });
      else declsByFqn.set(d.fqn, [{ file: k, decl: i }]);
    });
  }

  // ── Names ──
  const resolveName = (name: string, cx: Cx): { fqn: string; project: boolean } => {
    const segs = name.split('.');
    const head = segs[0]!;
    const { f } = cx;
    for (let d = cx.decl; d >= 0; d = f.decls[d]!.outer) {
      const cand = `${f.decls[d]!.fqn}.${name}`;
      if (allFqns.has(cand)) return { fqn: cand, project: true };
    }
    const imp = f.imports.find((i) => !i.wildcard && (i.alias ?? i.name.slice(i.name.lastIndexOf('.') + 1)) === head);
    if (imp) {
      const fqn = [imp.name, ...segs.slice(1)].join('.');
      return { fqn, project: allFqns.has(fqn) };
    }
    const same = f.package ? `${f.package}.${name}` : name;
    if (allFqns.has(same)) return { fqn: same, project: true };
    for (const w of f.imports) {
      if (!w.wildcard) continue;
      const cand = `${w.name}.${name}`;
      if (allFqns.has(cand)) return { fqn: cand, project: true };
    }
    if (allFqns.has(name)) return { fqn: name, project: true };
    // A plain name with no import and no wildcard import is in the file's own package (e.g. generated proto or Room
    // classes), unless the language imports it by default.
    if (segs.length === 1 && /^[A-Z]/.test(name) && f.package && !DEFAULT_NAMES.has(name) && !f.imports.some((i) => i.wildcard)) {
      return { fqn: `${f.package}.${name}`, project: false };
    }
    return { fqn: name, project: false };
  };

  const canon = (t: DiType, cx: Cx): Canon => {
    if (t.name === '*') return { key: '*', display: '*', project: false };
    const r = resolveName(t.name, cx);
    let head = CANON[r.fqn] ?? CANON[t.name] ?? r.fqn;
    if (!r.project && LANG_NAMES.has(t.name)) head = t.name;
    const dropArgs = head === 'Class';
    const args = !dropArgs && t.args?.length ? t.args.map((a) => canon(a, cx)) : undefined;
    const key = args ? `${head}<${args.map((a) => a.key).join(',')}>` : head;
    const display = (head.includes('.') ? shortName(head) : head) + (args ? `<${args.map((a) => a.display).join(', ')}>` : '');
    return { key, display, fqn: head.includes('.') ? head : undefined, project: r.project };
  };

  /** Strips `Provider<…>` / `Lazy<…>` (also inside map values) from a needed type. */
  const unwrap = (t: DiType, cx: Cx, koin: boolean): { type: DiType; wrapper?: string } => {
    let wrapper: string | undefined;
    let cur = t;
    for (;;) {
      const fqn = resolveName(cur.name, cx).fqn;
      // Koin injects `Lazy<T>` parameters lazily (compiler plugin and annotations).
      const w = WRAPPERS[fqn] ?? (koin && (fqn === 'Lazy' || fqn === 'kotlin.Lazy') ? 'Lazy' : undefined);
      if (!w || !cur.args?.[0]) break;
      wrapper = wrapper ? `${wrapper}<${w}>` : w;
      cur = cur.args[0];
    }
    const head = CANON[resolveName(cur.name, cx).fqn] ?? CANON[cur.name];
    if (head === 'Map' && cur.args?.length === 2) {
      const v = cur.args[1]!;
      if (WRAPPERS[resolveName(v.name, cx).fqn] && v.args?.[0]) cur = { ...cur, args: [cur.args[0]!, v.args[0]] };
    }
    return { type: cur, wrapper };
  };

  // ── Frameworks per Gradle module ──
  /** Frameworks each module depends on: production dependencies only, and with test ones. */
  const direct = new Map<string, Set<DiFramework>>();
  const directAll = new Map<string, Set<DiFramework>>();
  const addFw = (map: Map<string, Set<DiFramework>>, m: string, fw: DiFramework) => {
    let s = map.get(m);
    if (!s) map.set(m, (s = new Set()));
    s.add(fw);
  };
  for (const e of model.edges) {
    if (e.target !== 'library') continue;
    const fw: DiFramework | undefined = e.to.startsWith('com.google.dagger:') || e.to.startsWith('androidx.hilt:') ? 'dagger' : e.to.startsWith('io.insert-koin:') ? 'koin' : undefined;
    if (!fw) continue;
    addFw(directAll, e.from, fw);
    if (e.config.scope === 'main') addFw(direct, e.from, fw);
  }
  for (const m of model.modules) {
    for (const p of m.plugins) {
      const fw: DiFramework | undefined = p.id.includes('dagger.hilt') || p.id.startsWith('com.google.dagger') ? 'dagger' : p.id.startsWith('io.insert-koin') ? 'koin' : undefined;
      if (!fw) continue;
      addFw(direct, m.id, fw);
      addFw(directAll, m.id, fw);
    }
  }
  const projectFw = new Set<DiFramework>();
  for (const s of directAll.values()) for (const fw of s) projectFw.add(fw);
  const moduleDeps = new Map<string, string[]>();
  for (const e of model.edges) {
    if (e.target !== 'module') continue;
    const l = moduleDeps.get(e.from) ?? [];
    l.push(e.to);
    moduleDeps.set(e.from, l);
  }
  const transitiveCache = new Map<string, Set<DiFramework>>();
  const transitive = (m: string): Set<DiFramework> => {
    let s = transitiveCache.get(m);
    if (s) return s;
    s = new Set();
    const seen = new Set([m]);
    const queue = [m];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const fw of direct.get(cur) ?? []) s.add(fw);
      for (const n of moduleDeps.get(cur) ?? []) if (!seen.has(n)) (seen.add(n), queue.push(n));
    }
    transitiveCache.set(m, s);
    return s;
  };

  // ── Annotations ──
  const resolveAnn = (a: DiAnn, cx: Cx): RAnn => {
    const local = localName(a.name);
    const head = a.name.split('.')[0]!;
    const r = /^[a-z]/.test(head) ? { fqn: a.name, project: allFqns.has(a.name) } : resolveName(a.name, cx);
    const fqn = r.fqn;
    let fw: RAnn['fw'];
    if (fqn.startsWith('dagger.')) fw = 'dagger';
    else if (fqn.startsWith('org.koin.')) fw = 'koin';
    else if (fqn.startsWith('javax.inject.') || fqn.startsWith('jakarta.inject.')) fw = 'jsr';
    else if (r.project) fw = 'other';
    else if (DAGGER_ONLY.has(local)) fw = 'dagger';
    else if (KOIN_ONLY.has(local)) fw = 'koin';
    else fw = 'either';
    return { local, fqn, fw, ann: a };
  };
  const rAnns = (anns: DiAnn[] | undefined, cx: Cx) => (anns ?? []).map((a) => resolveAnn(a, cx));

  /** Frameworks a class using shared (JSR-330) or ambiguous annotations belongs to. */
  const frameworksFor = (module: string, anns: RAnn[], testCode = false): { fws: DiFramework[]; inferred: boolean } => {
    const own = new Set<DiFramework>();
    for (const a of anns) if (a.fw === 'dagger' || a.fw === 'koin') own.add(a.fw);
    if (own.size) return { fws: [...own], inferred: false };
    const d = new Set([...((testCode ? directAll : direct).get(module) ?? [])]);
    if (d.size === 1) return { fws: [...d], inferred: false };
    const t = d.size ? d : transitive(module);
    if (t.size === 1) return { fws: [...t], inferred: true };
    if (t.size === 2) return { fws: ['dagger', 'koin'], inferred: true };
    if (projectFw.size) return { fws: [...projectFw], inferred: true };
    return { fws: ['dagger', 'koin'], inferred: true };
  };

  // ── Pass 1: annotation classes that are qualifiers or scopes; constructors by class ──
  const qualifierFqns = new Set<string>();
  const scopeFqns = new Set<string>();
  const mapKeyFqns = new Set<string>();
  const classFacts = new Map<string, { k: number; cls: DiClassFacts }[]>();
  files.forEach(({ f, fi }, k) => {
    for (const cls of f.di?.classes ?? []) {
      const d = f.decls[cls.decl];
      if (!d) continue;
      const l = classFacts.get(d.fqn);
      if (l) l.push({ k, cls });
      else classFacts.set(d.fqn, [{ k, cls }]);
      if (d.kind !== 'annotation') continue;
      const anns = rAnns(cls.anns, { f, fi, decl: cls.decl });
      if (anns.some((a) => a.local === 'Qualifier')) qualifierFqns.add(d.fqn);
      if (anns.some((a) => a.local === 'Scope')) scopeFqns.add(d.fqn);
      if (anns.some((a) => a.local === 'MapKey')) mapKeyFqns.add(d.fqn);
    }
  });

  const qualifierOf = (anns: RAnn[]): string | undefined => {
    for (const a of anns) {
      if (a.local === 'Named' && a.fw !== 'other') return `Named(${a.ann.args?.[0]?.strings?.[0] ?? a.ann.args?.[0]?.text ?? ''})`;
      if (a.local === 'ApplicationContext' || a.local === 'ActivityContext') return a.local;
      if (qualifierFqns.has(a.fqn)) {
        const arg = a.ann.args?.[0];
        const v = arg ? (arg.strings?.[0] ?? arg.text.slice(arg.text.lastIndexOf('.') + 1)) : '';
        return v ? `${a.local}(${v})` : a.local;
      }
    }
    return undefined;
  };
  const scopeOf = (anns: RAnn[]): string | undefined => anns.find((a) => (BUILTIN_SCOPES.has(a.local) && a.fw !== 'other') || scopeFqns.has(a.fqn))?.local;

  // ── Containers ──
  const containers: DiContainer[] = [];
  const containerIdx = new Map<string, number>();
  const container = (c: Omit<DiContainer, 'links'> & { links?: DiContainer['links'] }): DiContainer => {
    const existing = containerIdx.get(c.id);
    if (existing !== undefined) return containers[existing]!;
    const full: DiContainer = { links: [], ...c };
    containerIdx.set(c.id, containers.length);
    containers.push(full);
    return full;
  };
  const byId = (id: string) => containers[containerIdx.get(id)!];
  const link = (from: DiContainer, to: string, kind: ContainerLinkKind, line?: number, text?: string) => {
    if (from.id === to || from.links.some((l) => l.to === to && l.kind === kind)) return;
    from.links.push({ to, kind, ...(line ? { line } : {}), ...(text ? { text } : {}) });
  };

  const hiltComponent = (name: string): DiContainer => {
    const n = HILT_ALIASES[name] ?? name;
    const id = `hc:${n}`;
    const existing = byId(id);
    if (existing) return existing;
    const parentName = HILT_PARENT[n];
    const parent = parentName ? hiltComponent(parentName) : undefined;
    const c = container({ id, kind: 'hilt-component', framework: 'dagger', name: n, fqn: `dagger.hilt.components.${n}`, ...(parent ? { parent: parent.id } : {}) });
    if (parent) link(c, parent.id, 'child-of');
    return c;
  };
  const unscoped = (fw: DiFramework) =>
    container({ id: `u:${fw}`, kind: 'unscoped', framework: fw, name: fw === 'dagger' ? 'Unscoped @Inject classes' : 'Not in a scanned Koin module' });

  /** Containers made for a class, by its fully-qualified name. */
  const containersOfFqn = new Map<string, string[]>();
  const addFqnContainer = (fqn: string, id: string) => {
    const l = containersOfFqn.get(fqn);
    if (l) {
      if (!l.includes(id)) l.push(id);
    } else containersOfFqn.set(fqn, [id]);
  };
  /** Custom Hilt components (@DefineComponent) by fqn. */
  const customHilt = new Map<string, string>();
  const hiltTarget = (name: string, cx: Cx): DiContainer => {
    const local = localName(name);
    if (local in HILT_PARENT || local in HILT_ALIASES) return hiltComponent(local);
    const r = resolveName(name, cx);
    const custom = customHilt.get(r.fqn);
    if (custom) return byId(custom)!;
    for (const id of containersOfFqn.get(r.fqn) ?? []) return byId(id)!;
    return container({ id: `hc:${r.fqn}`, kind: 'hilt-component', framework: 'dagger', name: local, fqn: r.fqn });
  };

  const lineText = (k: number, line: number) => files[k]?.f.di?.lines[line] ?? '';
  const kOfFile = new Map(files.map((x, k) => [x.fi, k]));

  // Pass 2: containers declared by classes.
  type ClassRole = { k: number; cls: DiClassFacts; anns: RAnn[]; cx: Cx; ci: number; fqn: string };
  const roles: ClassRole[] = [];
  files.forEach(({ f, fi, declClass }, k) => {
    for (const cls of f.di?.classes ?? []) {
      const d = f.decls[cls.decl];
      if (!d) continue;
      const cx: Cx = { f, fi, decl: cls.decl };
      roles.push({ k, cls, anns: rAnns(cls.anns, cx), cx, ci: declClass[cls.decl] ?? -1, fqn: d.fqn });
    }
  });
  const fileScope = (fi: number) => code.files[fi]!.scope;
  const classId = (r: ClassRole) => (r.ci >= 0 ? code.classes[r.ci]!.id : `${r.fqn}@${r.cx.fi}`);
  const baseOf = (r: ClassRole, line?: number) => ({
    fqn: r.fqn,
    class: r.ci >= 0 ? r.ci : undefined,
    file: r.cx.fi,
    line: line ?? r.cx.f.decls[r.cls.decl]!.line,
    module: code.files[r.cx.fi]!.module,
    ...(fileScope(r.cx.fi) !== 'main' ? { test: true } : {}),
  });

  for (const r of roles) {
    const def = r.anns.find((a) => a.local === 'DefineComponent');
    if (def) {
      const c = container({ id: `hc:${r.fqn}`, kind: 'hilt-component', framework: 'dagger', name: shortName(r.fqn), ...baseOf(r) });
      customHilt.set(r.fqn, c.id);
      addFqnContainer(r.fqn, c.id);
    }
  }
  for (const r of roles) {
    const comp = r.anns.find((a) => (a.local === 'Component' || a.local === 'Subcomponent') && a.fw !== 'koin' && a.fw !== 'other');
    if (comp) {
      const c = container({ id: `dc:${classId(r)}`, kind: comp.local === 'Component' ? 'component' : 'subcomponent', framework: 'dagger', name: shortName(r.fqn), ...baseOf(r) });
      const scopes = r.anns.filter((a) => (BUILTIN_SCOPES.has(a.local) && a.fw !== 'other') || scopeFqns.has(a.fqn)).map((a) => a.local);
      if (scopes.length) c.scopes = scopes;
      addFqnContainer(r.fqn, c.id);
      continue;
    }
    const mod = r.anns.find((a) => a.local === 'Module');
    if (!mod) continue;
    const isKoin = mod.fw === 'koin' || (mod.fw !== 'dagger' && frameworksFor(code.files[r.cx.fi]!.module, r.anns).fws[0] === 'koin' && !r.anns.some((a) => a.fw === 'dagger'));
    if (isKoin) {
      const c = container({ id: `ka:${classId(r)}`, kind: 'koin-module', framework: 'koin', name: shortName(r.fqn), ...baseOf(r) });
      const scan = r.anns.find((a) => a.local === 'ComponentScan');
      if (scan) c.scans = scan.ann.args?.flatMap((a) => a.strings ?? []).filter(Boolean) ?? [];
      if (scan && !c.scans?.length) c.scans = [r.cx.f.package];
      if (r.anns.some((a) => a.local === 'Configuration')) c.configuration = true;
      addFqnContainer(r.fqn, c.id);
    } else {
      const c = container({ id: `dm:${classId(r)}`, kind: 'dagger-module', framework: 'dagger', name: shortName(r.fqn), ...baseOf(r) });
      addFqnContainer(r.fqn, c.id);
    }
  }
  const containersOf = (name: string, cx: Cx) => containersOfFqn.get(resolveName(name, cx).fqn) ?? [];

  // Links between class containers: installs, includes, subcomponents, component modules and dependencies.
  for (const r of roles) {
    const own = containersOfFqn.get(r.fqn)?.find((id) => byId(id)!.file === r.cx.fi);
    if (!own) continue;
    const c = byId(own)!;
    const line = r.cx.f.decls[r.cls.decl]!.line;
    for (const a of r.anns) {
      const args = a.ann.args ?? [];
      const classesIn = (name?: string) => args.filter((x) => (name ? x.name === name : true)).flatMap((x) => x.classes ?? []);
      if (a.local === 'InstallIn' || a.local === 'TestInstallIn') {
        const comps = a.local === 'InstallIn' ? classesIn() : classesIn('components');
        for (const name of comps) {
          const target = hiltTarget(name, r.cx);
          link(c, target.id, 'installed-in', line);
          c.parent ??= target.id;
        }
        if (a.local === 'TestInstallIn') {
          c.test = true;
          for (const name of classesIn('replaces')) for (const id of containersOf(name, r.cx)) link(c, id, 'replaces', line);
        }
      } else if (a.local === 'Module' && c.kind !== 'component' && c.kind !== 'subcomponent') {
        for (const name of classesIn('includes')) for (const id of containersOf(name, r.cx)) link(c, id, 'includes', line);
        for (const name of classesIn('subcomponents')) {
          for (const id of containersOf(name, r.cx)) {
            const sub = byId(id)!;
            link(sub, c.id, 'child-of', line);
          }
        }
      } else if ((a.local === 'Component' || a.local === 'Subcomponent') && (c.kind === 'component' || c.kind === 'subcomponent')) {
        const mods = args.some((x) => x.name) ? classesIn('modules') : classesIn();
        for (const name of mods) {
          for (const id of containersOf(name, r.cx)) {
            const m = byId(id)!;
            link(m, c.id, 'installed-in', line);
            m.parent ??= c.id;
          }
        }
        for (const name of classesIn('dependencies')) for (const id of containersOf(name, r.cx)) link(c, id, 'depends-on', line);
      }
    }
  }
  // A subcomponent listed by a module sits inside the component that module is installed in.
  for (const c of containers) {
    if (c.kind !== 'subcomponent' || c.parent) continue;
    const viaModule = c.links.find((l) => l.kind === 'child-of');
    const mod = viaModule ? byId(viaModule.to) : undefined;
    if (mod?.parent) {
      c.parent = mod.parent;
      link(c, mod.parent, 'child-of');
    }
  }

  // Koin DSL modules and applications.
  const koinByName = new Map<string, string[]>();
  files.forEach(({ f, fi }) => {
    for (const m of f.di?.koinModules ?? []) {
      const id = `kd:${fi}:${m.line}`;
      const fileName = f.path.slice(f.path.lastIndexOf('/') + 1);
      const name = m.name.startsWith('module@') ? `module { } in ${fileName}:${m.line}` : m.name;
      container({ id, kind: 'koin-module', framework: 'koin', name, file: fi, line: m.line, module: code.files[fi]!.module, ...(code.files[fi]!.scope !== 'main' ? { test: true } : {}) });
      const key = f.package ? `${f.package}.${m.name}` : m.name;
      koinByName.set(key, [...(koinByName.get(key) ?? []), id]);
    }
  });
  const koinModuleRefs = (name: string, cx: Cx): string[] => {
    const nm = name.replace(/\(\)$/, '');
    const inline = /^module@(\d+)$/.exec(nm);
    if (inline) return byId(`kd:${cx.fi}:${inline[1]}`) ? [`kd:${cx.fi}:${inline[1]}`] : [];
    const simple = nm.slice(nm.lastIndexOf('.') + 1);
    const sameFile = containers.filter((c) => c.kind === 'koin-module' && c.file === cx.fi && c.name === simple).map((c) => c.id);
    if (sameFile.length) return sameFile;
    const imp = cx.f.imports.find((i) => !i.wildcard && (i.alias ?? i.name.slice(i.name.lastIndexOf('.') + 1)) === simple);
    if (imp && koinByName.has(imp.name)) return koinByName.get(imp.name)!;
    const pkg = cx.f.package ? `${cx.f.package}.${simple}` : simple;
    if (koinByName.has(pkg)) return koinByName.get(pkg)!;
    for (const w of cx.f.imports) if (w.wildcard && koinByName.has(`${w.name}.${simple}`)) return koinByName.get(`${w.name}.${simple}`)!;
    // Annotated module class: `MyModule().module`, `MyModule::class`.
    const cls = containersOf(simple.replace(/^module$/, nm.split('.').slice(-2, -1)[0] ?? simple), cx).filter((id) => id.startsWith('ka:'));
    if (cls.length) return cls;
    return containers.filter((c) => c.kind === 'koin-module' && c.name === simple).map((c) => c.id);
  };
  files.forEach(({ f, fi }) => {
    for (const m of f.di?.koinModules ?? []) {
      const c = byId(`kd:${fi}:${m.line}`)!;
      const cx: Cx = { f, fi, decl: m.owner };
      for (const inc of m.includes) for (const id of koinModuleRefs(inc, cx)) link(c, id, 'includes', m.line);
    }
  });
  const configurationModules = () => containers.filter((c) => c.configuration).map((c) => c.id);
  const koinApps = new Set<number>();
  files.forEach(({ f, fi }) => {
    for (const s of f.di?.koinStarts ?? []) {
      const owner = f.decls[s.owner];
      const c = container({ id: `kp:${fi}:${s.line}`, kind: 'koin-app', framework: 'koin', name: owner && owner.kind !== 'file' ? owner.name : 'startKoin', file: fi, line: s.line, module: code.files[fi]!.module });
      const cx: Cx = { f, fi, decl: s.owner };
      for (const name of s.modules) for (const id of koinModuleRefs(name, cx)) link(c, id, 'loads', s.line);
      if (s.configuration) for (const id of configurationModules()) link(c, id, 'loads', s.line);
      koinApps.add(fi);
    }
  });
  for (const r of roles) {
    if (!r.anns.some((a) => a.local === 'KoinApplication') || koinApps.has(r.cx.fi)) continue;
    const c = container({ id: `kp:${r.cx.fi}:${r.cx.f.decls[r.cls.decl]!.line}`, kind: 'koin-app', framework: 'koin', name: shortName(r.fqn), ...baseOf(r) });
    for (const id of configurationModules()) link(c, id, 'loads');
  }

  /** Koin module that scans the package a class is in (the deepest scan wins). */
  const scanningModule = (pkg: string): string | undefined => {
    let best: DiContainer | undefined;
    let bestLen = -1;
    for (const c of containers) {
      for (const s of c.scans ?? []) {
        if ((pkg === s || pkg.startsWith(s + '.')) && s.length > bestLen) {
          best = c;
          bestLen = s.length;
        }
      }
    }
    return best?.id;
  };

  // ── Bindings ──
  const bindings: DiBinding[] = [];
  const pending: PendingNeed[] = [];
  const keyFor = (t: DiType, cx: Cx, qualifier?: string) => {
    const c = canon(t, cx);
    return { ...c, key: qualifier ? `${c.key}@${qualifier}` : c.key };
  };
  const addBinding = (b: Omit<DiBinding, 'needs' | 'text'> & { k: number }): number => {
    const { k, ...rest } = b;
    bindings.push({ ...rest, text: lineText(k, b.line), needs: [] });
    return bindings.length - 1;
  };
  const need = (binding: number, type: DiType | undefined, cx: Cx, opts: { qualifier?: string; name?: string; line: number; textCx?: Cx }) => {
    if (!type) return;
    pending.push({ binding, type, cx, qualifier: opts.qualifier, name: opts.name, line: opts.line, textCx: opts.textCx ?? cx });
  };
  const paramNeeds = (binding: number, params: DiParam[], cx: Cx, skip: (a: RAnn[]) => boolean, fallbackLine: number) => {
    for (const p of params) {
      const pa = rAnns(p.anns, cx);
      if (skip(pa)) continue;
      need(binding, p.type, cx, { qualifier: qualifierOf(pa), name: p.name, line: p.line ?? fallbackLine });
    }
  };
  const injectMemberNeeds = (binding: number, cls: DiClassFacts, cx: Cx) => {
    for (const m of cls.members ?? []) {
      const ma = rAnns(m.anns, cx);
      if (!ma.some((a) => a.local === 'Inject')) continue;
      if (m.kind === 'prop') need(binding, m.type, cx, { qualifier: qualifierOf(ma), name: m.name, line: m.line });
      else paramNeeds(binding, m.params ?? [], cx, () => false, m.line);
    }
  };
  const isAssisted = (a: RAnn[]) => a.some((x) => x.local === 'Assisted');
  const isKoinParam = (a: RAnn[]) => a.some((x) => x.local === 'InjectedParam' || x.local === 'Property');
  const ctorWith = (cls: DiClassFacts, cx: Cx, local: string) => cls.ctors?.find((c) => rAnns(c.anns, cx).some((a) => a.local === local));

  /** Map key type for `@IntoMap` from its key annotation. */
  const mapKeyType = (anns: RAnn[]): DiType => {
    for (const a of anns) {
      if (a.local === 'StringKey') return { name: 'String' };
      if (a.local === 'IntKey') return { name: 'Int' };
      if (a.local === 'LongKey') return { name: 'Long' };
      if (a.local === 'ClassKey' || mapKeyFqns.has(a.fqn) || a.local.endsWith('Key')) {
        const arg = a.ann.args?.[0];
        if (!arg || arg.classes?.length) return { name: 'Class' };
        if (arg.strings?.length) return { name: 'String' };
        if (/^-?\d+L?$/.test(arg.text)) return { name: /L$/.test(arg.text) ? 'Long' : 'Int' };
        return { name: 'Class' };
      }
    }
    return { name: '?' };
  };

  /** The class of a Hilt entry point from its supertypes (through project base classes). */
  const entryPointComponent = (r: ClassRole): string => {
    const seen = new Set<string>();
    let names = r.cls.supertypes ?? [];
    let cx = r.cx;
    for (let depth = 0; depth < 6 && names.length; depth++) {
      for (const n of names) {
        const s = localName(n);
        if (/Fragment$/.test(s)) return 'FragmentComponent';
        if (/Activity$/.test(s)) return 'ActivityComponent';
        if (/Service$/.test(s)) return 'ServiceComponent';
        if (/Receiver$/.test(s)) return 'SingletonComponent';
        if (/(View|Layout|Group)$/.test(s)) return r.anns.some((a) => a.local === 'WithFragmentBindings') ? 'ViewWithFragmentComponent' : 'ViewComponent';
      }
      const next: string[] = [];
      for (const n of names) {
        const fqn = resolveName(n, cx).fqn;
        if (seen.has(fqn)) continue;
        seen.add(fqn);
        const base = classFacts.get(fqn)?.[0];
        if (base) {
          next.push(...(base.cls.supertypes ?? []));
          cx = { f: files[base.k]!.f, fi: files[base.k]!.fi, decl: base.cls.decl };
        }
      }
      names = next;
    }
    return 'ActivityComponent';
  };

  /** Container for a scoped Dagger binding: the Hilt component of its scope, or the Dagger component with it. */
  const daggerScopeContainer = (scope: string | undefined): string => {
    if (!scope || scope === 'Reusable') return unscoped('dagger').id;
    const comp = containers.find((c) => (c.kind === 'component' || c.kind === 'subcomponent') && c.scopes?.includes(scope));
    if (comp) return comp.id;
    const hilt = HILT_SCOPE_COMPONENT[scope];
    if (hilt) return hiltComponent(hilt).id;
    return unscoped('dagger').id;
  };

  const consumerOfClass = new Map<string, number>();
  const injectionTargets: { component: string; type: DiType; cx: Cx; line: number }[] = [];

  for (const r of roles) {
    const { cls, anns, cx, k, fqn } = r;
    const module = code.files[cx.fi]!.module;
    const declLine = cx.f.decls[cls.decl]!.line;
    const label = shortName(fqn);
    const cls0 = r.ci >= 0 ? r.ci : undefined;
    const own = containersOfFqn.get(fqn)?.find((id) => byId(id)!.file === cx.fi);
    const ownC = own ? byId(own) : undefined;
    const outerDecl = cx.f.decls[cls.decl]!.outer;
    const outerFqn = outerDecl >= 0 ? cx.f.decls[outerDecl]!.fqn : undefined;
    const outerC = outerFqn ? containersOfFqn.get(outerFqn)?.map((id) => byId(id)!).find((c) => c.file === cx.fi) : undefined;
    const has = (local: string) => anns.some((a) => a.local === local && a.fw !== 'other');

    // Members of modules (also of a module's companion object).
    const memberHost = ownC?.kind === 'dagger-module' || ownC?.kind === 'koin-module' ? ownC : outerC && (outerC.kind === 'dagger-module' || outerC.kind === 'koin-module') && cls.decl >= 0 && cx.f.decls[cls.decl]!.kind === 'object' ? outerC : undefined;
    if (memberHost) {
      for (const m of cls.members ?? []) {
        const mcx: Cx = { ...cx, decl: cls.decl };
        const ma = rAnns(m.anns, mcx);
        const q = qualifierOf(ma);
        const scope = scopeOf(ma);
        if (memberHost.kind === 'dagger-module') {
          const provides = ma.some((a) => a.local === 'Provides');
          const binds = ma.some((a) => a.local === 'Binds');
          const multibinds = ma.some((a) => a.local === 'Multibinds');
          const optional = ma.some((a) => a.local === 'BindsOptionalOf');
          if (!provides && !binds && !multibinds && !optional) continue;
          if (!m.type) continue;
          let type = m.type;
          let multibinding: DiBinding['multibinding'];
          if (ma.some((a) => a.local === 'IntoSet')) {
            type = { name: 'Set', args: [m.type] };
            multibinding = 'set';
          } else if (ma.some((a) => a.local === 'ElementsIntoSet')) multibinding = 'set';
          else if (ma.some((a) => a.local === 'IntoMap')) {
            type = { name: 'Map', args: [mapKeyType(ma), m.type] };
            multibinding = 'map';
          } else if (optional) type = { name: 'Optional', args: [m.type] };
          else if (multibinds) multibinding = canon(m.type, mcx).key.startsWith('Map') ? 'map' : 'set';
          const kc = keyFor(type, mcx, q);
          const kind: BindingKind = provides ? 'provides' : binds ? 'binds' : multibinds ? 'multibinds' : 'optional';
          const b = addBinding({
            k, kind, role: 'provider', frameworks: ['dagger'], key: kc.key, label: kc.display, type: kc.display, ...(q ? { qualifier: q } : {}),
            ...(multibinding ? { multibinding } : {}), ...(scope ? { scope } : {}), container: memberHost.id, class: cls0, member: m.name,
            file: cx.fi, line: m.line, ...(kc.project ? { provided: classIndexOf(kc.fqn) } : {}),
          });
          if (provides || binds) paramNeeds(b, m.params ?? [], mcx, () => false, m.line);
        } else {
          const kind = koinMemberKind(ma);
          if (!kind || !m.type) continue;
          const kc = keyFor(m.type, mcx, q);
          const b = addBinding({
            k, kind, role: 'provider', frameworks: ['koin'], key: kc.key, label: kc.display, type: kc.display, ...(q ? { qualifier: q } : {}),
            ...(scope ? { scope } : { scope: KIND_LIFETIME[kind] }), container: memberHost.id, class: cls0, member: m.name, file: cx.fi, line: m.line,
            ...(kc.project ? { provided: classIndexOf(kc.fqn) } : {}),
          });
          const bindsArg = ma.flatMap((a) => (a.ann.args ?? []).filter((x) => x.name === 'binds').flatMap((x) => x.classes ?? []));
          if (bindsArg.length) bindings[b]!.alsoKeys = bindsArg.map((n) => keyFor({ name: n }, mcx, q).key);
          paramNeeds(b, m.params ?? [], mcx, isKoinParam, m.line);
        }
      }
    }

    // Components: provision methods, members-injection methods, factory / builder instances.
    if (ownC && (ownC.kind === 'component' || ownC.kind === 'subcomponent')) {
      let site = -1;
      for (const m of cls.members ?? []) {
        if (m.kind !== 'fun' && m.kind !== 'prop') continue;
        if (!m.abstract) continue;
        const mcx: Cx = { ...cx, decl: cls.decl };
        const params = m.params ?? [];
        if (params.length === 1 && (!m.type || canon(m.type, mcx).key === canon(params[0]!.type ?? { name: '?' }, mcx).key)) {
          if (params[0]!.type) injectionTargets.push({ component: ownC.id, type: params[0]!.type, cx: mcx, line: m.line });
          continue;
        }
        if (params.length || !m.type) continue;
        // Returns a subcomponent (or its factory): that subcomponent sits inside this component.
        const ret = resolveName(m.type.name, mcx).fqn;
        const sub = (containersOfFqn.get(ret) ?? containersOfFqn.get(ret.replace(/\.(Factory|Builder)$/, '')) ?? []).map((id) => byId(id)!).find((c) => c.kind === 'subcomponent');
        if (sub) {
          sub.parent ??= ownC.id;
          link(sub, ownC.id, 'child-of', m.line);
          continue;
        }
        if (site < 0) site = addBinding({ k, kind: 'injection-site', role: 'consumer', frameworks: ['dagger'], key: '', label, type: label, container: ownC.id, class: cls0, file: cx.fi, line: declLine });
        need(site, m.type, mcx, { qualifier: qualifierOf(rAnns(m.anns, mcx)), name: m.name, line: m.line });
      }
    }
    if (outerC && (outerC.kind === 'component' || outerC.kind === 'subcomponent') && anns.some((a) => /^(Sub)?[cC]omponent\.(Factory|Builder)$/.test(a.local) || a.local === 'Factory' || a.local === 'Builder')) {
      for (const m of cls.members ?? []) {
        const mcx: Cx = { ...cx, decl: cls.decl };
        const ma = rAnns(m.anns, mcx);
        const params = m.params ?? [];
        for (const p of params) {
          const pa = rAnns(p.anns, mcx);
          const onParam = pa.some((a) => a.local === 'BindsInstance');
          if (!onParam && !(ma.some((a) => a.local === 'BindsInstance') && params.length === 1)) continue;
          if (!p.type) continue;
          const q = qualifierOf(pa) ?? qualifierOf(ma);
          const kc = keyFor(p.type, mcx, q);
          addBinding({ k, kind: 'binds-instance', role: 'provider', frameworks: ['dagger'], key: kc.key, label: kc.display, type: kc.display, ...(q ? { qualifier: q } : {}), container: outerC.id, class: cls0, member: m.name, file: cx.fi, line: p.line ?? m.line });
        }
      }
    }

    // Class-level roles.
    const injectCtor = ctorWith(cls, cx, 'Inject');
    const assistedCtor = ctorWith(cls, cx, 'AssistedInject');
    const firstCtor = cls.ctors?.[0];
    const classScope = scopeOf(anns);
    const koinClassKind = koinMemberKind(anns.filter((a) => a.fw === 'koin' || a.fw === 'either'));
    if (has('HiltViewModel')) {
      const b = addBinding({ k, kind: 'hilt-viewmodel', role: 'provider', frameworks: ['dagger'], key: canon({ name: fqn }, cx).key, label, type: label, container: hiltComponent('ViewModelComponent').id, class: cls0, provided: cls0, file: cx.fi, line: declLine });
      const ctor = injectCtor ?? assistedCtor ?? firstCtor;
      if (ctor) paramNeeds(b, ctor.params, cx, isAssisted, ctor.line);
      injectMemberNeeds(b, cls, cx);
    } else if (has('HiltWorker')) {
      const b = addBinding({ k, kind: 'hilt-worker', role: 'provider', frameworks: ['dagger'], key: canon({ name: fqn }, cx).key, label, type: label, container: hiltComponent('SingletonComponent').id, class: cls0, provided: cls0, file: cx.fi, line: declLine });
      const ctor = assistedCtor ?? injectCtor ?? firstCtor;
      if (ctor) paramNeeds(b, ctor.params, cx, isAssisted, ctor.line);
    } else if (has('AssistedFactory')) {
      const b = addBinding({ k, kind: 'assisted-factory', role: 'provider', frameworks: ['dagger'], key: canon({ name: fqn }, cx).key, label, type: label, container: unscoped('dagger').id, class: cls0, provided: cls0, file: cx.fi, line: declLine });
      const make = cls.members?.find((m) => m.kind === 'fun' && m.abstract && m.type);
      if (make) need(b, make.type, { ...cx, decl: cls.decl }, { name: make.name, line: make.line });
    } else if (assistedCtor) {
      const b = addBinding({ k, kind: 'assisted-inject', role: 'provider', frameworks: ['dagger'], key: canon({ name: fqn }, cx).key, label, type: label, container: unscoped('dagger').id, class: cls0, provided: cls0, file: cx.fi, line: declLine });
      paramNeeds(b, assistedCtor.params, cx, isAssisted, assistedCtor.line);
    } else if (koinClassKind && !ownC) {
      providerClass(r, koinClassKind, ['koin'], false, anns, label, declLine);
    } else if (injectCtor || (classScope && anns.some((a) => a.fw === 'jsr') && !ownC && !has('Qualifier') && !has('Scope'))) {
      const { fws, inferred } = frameworksFor(module, [...anns, ...rAnns(injectCtor?.anns, cx)], fileScope(cx.fi) !== 'main');
      if (injectCtor || fws.includes('koin')) {
        const fw2 = injectCtor ? fws : fws.filter((f) => f === 'koin');
        providerClass(r, fw2.includes('dagger') ? 'inject' : classScope === 'Singleton' ? 'koin-single' : 'koin-factory', fw2, inferred, anns, label, declLine);
      }
    }

    // Injection sites.
    const injectMembers = (cls.members ?? []).some((m) => rAnns(m.anns, cx).some((a) => a.local === 'Inject'));
    if (has('AndroidEntryPoint') || has('HiltAndroidApp') || has('HiltAndroidTest')) {
      const comp = has('HiltAndroidApp') || has('HiltAndroidTest') ? 'SingletonComponent' : entryPointComponent(r);
      const b = addBinding({ k, kind: 'injection-site', role: 'consumer', frameworks: ['dagger'], key: '', label, type: label, container: hiltComponent(comp).id, class: cls0, file: cx.fi, line: declLine });
      injectMemberNeeds(b, cls, cx);
      consumerOfClass.set(fqn, b);
    } else if (has('EntryPoint') || has('EarlyEntryPoint')) {
      const inst = anns.find((a) => a.local === 'InstallIn');
      const target = inst?.ann.args?.[0]?.classes?.[0];
      const b = addBinding({ k, kind: 'injection-site', role: 'consumer', frameworks: ['dagger'], key: '', label, type: label, container: target ? hiltTarget(target, cx).id : undefined, class: cls0, file: cx.fi, line: declLine });
      for (const m of cls.members ?? []) {
        if (!m.abstract || !m.type || m.params?.length) continue;
        const mcx: Cx = { ...cx, decl: cls.decl };
        need(b, m.type, mcx, { qualifier: qualifierOf(rAnns(m.anns, mcx)), name: m.name, line: m.line });
      }
    } else if (injectMembers && !injectCtor && !bindings.some((b) => b.class === cls0 && b.role === 'provider' && b.file === cx.fi)) {
      const b = addBinding({ k, kind: 'injection-site', role: 'consumer', frameworks: frameworksFor(module, anns, fileScope(cx.fi) !== 'main').fws, key: '', label, type: label, class: cls0, file: cx.fi, line: declLine });
      injectMemberNeeds(b, cls, cx);
      consumerOfClass.set(fqn, b);
    }
  }

  function providerClass(r: ClassRole, kind: BindingKind, fws: DiFramework[], inferred: boolean, anns: RAnn[], label: string, line: number) {
    const { cls, cx, k, fqn } = r;
    const q = qualifierOf(anns);
    const scope = scopeOf(anns);
    let containerId: string;
    if (fws.includes('dagger')) containerId = daggerScopeContainer(scope);
    else containerId = scanningModule(cx.f.package) ?? unscoped('koin').id;
    const kc = keyFor({ name: fqn }, cx, q);
    const b = addBinding({
      k, kind, role: 'provider', frameworks: fws, ...(inferred ? { inferredFramework: true } : {}), key: kc.key, label, type: label,
      ...(q ? { qualifier: q } : {}), ...(scope ? { scope } : fws.includes('koin') && !fws.includes('dagger') ? { scope: KIND_LIFETIME[kind] } : {}),
      container: containerId, class: r.ci >= 0 ? r.ci : undefined, provided: r.ci >= 0 ? r.ci : undefined, file: cx.fi, line,
    });
    if (fws.includes('koin')) {
      const bindsArg = anns.flatMap((a) => (a.ann.args ?? []).filter((x) => x.name === 'binds').flatMap((x) => x.classes ?? []));
      const supers = bindsArg.length ? bindsArg : (cls.supertypes ?? []);
      const also = supers.map((n) => keyFor({ name: n }, cx, q)).filter((c) => !LANG_NAMES.has(c.key)).map((c) => c.key);
      if (also.length) bindings[b]!.alsoKeys = [...new Set(also)];
    }
    const ctor = ctorWith(cls, cx, 'Inject') ?? cls.ctors?.[0];
    if (ctor) paramNeeds(b, ctor.params, cx, fws.includes('koin') && !fws.includes('dagger') ? isKoinParam : isAssisted, ctor.line);
    injectMemberNeeds(b, cls, cx);
  }

  function classIndexOf(fqn: string | undefined): number | undefined {
    if (!fqn) return undefined;
    const d = declsByFqn.get(fqn)?.[0];
    if (!d) return undefined;
    const ci = files[d.file]!.declClass[d.decl];
    return ci !== undefined && ci >= 0 ? ci : undefined;
  }

  // Members injection through a component's `inject(target)` method.
  for (const t of injectionTargets) {
    const fqn = resolveName(t.type.name, t.cx).fqn;
    const existing = consumerOfClass.get(fqn);
    if (existing !== undefined) {
      bindings[existing]!.container ??= t.component;
      continue;
    }
    const facts = classFacts.get(fqn)?.[0];
    if (!facts) continue;
    const fk = files[facts.k]!;
    const cx: Cx = { f: fk.f, fi: fk.fi, decl: facts.cls.decl };
    const ci = fk.declClass[facts.cls.decl];
    const b = addBinding({ k: facts.k, kind: 'injection-site', role: 'consumer', frameworks: ['dagger'], key: '', label: shortName(fqn), type: shortName(fqn), container: t.component, class: ci !== undefined && ci >= 0 ? ci : undefined, file: fk.fi, line: fk.f.decls[facts.cls.decl]!.line });
    injectMemberNeeds(b, facts.cls, cx);
    consumerOfClass.set(fqn, b);
  }

  // Koin DSL definitions.
  files.forEach(({ f, fi }, k) => {
    for (const m of f.di?.koinModules ?? []) {
      const modId = `kd:${fi}:${m.line}`;
      const cx: Cx = { f, fi, decl: m.owner };
      for (const def of m.defs) {
        let containerId = modId;
        if (def.scope) {
          const sid = `${modId}|s:${def.scope}`;
          const sc = container({ id: sid, kind: 'koin-scope', framework: 'koin', name: `scope<${def.scope}>`, parent: modId, file: fi, line: def.line, module: code.files[fi]!.module });
          link(sc, modId, 'child-of');
          containerId = sid;
        }
        koinDefBinding(def, cx, k, containerId);
      }
    }
  });

  function koinDefBinding(def: KoinDef, cx: Cx, k: number, containerId: string) {
    const kind = KOIN_DEF_KIND[def.kind];
    const provided: DiType | undefined = def.type ?? (def.ctor ? { name: def.ctor } : undefined);
    const kc = provided ? keyFor(provided, cx, def.qualifier) : undefined;
    const label = kc?.display ?? '(type not written)';
    const b = addBinding({
      k, kind, role: 'provider', frameworks: ['koin'], key: kc?.key ?? `?${cx.fi}:${def.line}`, label, type: label, ...(def.qualifier ? { qualifier: def.qualifier } : {}),
      scope: KIND_LIFETIME[kind], container: containerId, file: cx.fi, line: def.line, ...(kc?.project ? { provided: classIndexOf(kc.fqn) } : {}),
    });
    if (def.binds.length) bindings[b]!.alsoKeys = def.binds.map((n) => keyFor({ name: n }, cx, def.qualifier).key);
    // Constructor parameters, read in the file of the class being built.
    const ctorFqn = def.ctor ? resolveName(def.ctor, cx).fqn : undefined;
    const target = ctorFqn ? classFacts.get(ctorFqn)?.[0] : undefined;
    const tcx: Cx | undefined = target ? { f: files[target.k]!.f, fi: files[target.k]!.fi, decl: target.cls.decl } : undefined;
    const params = target?.cls.ctors?.[0]?.params ?? [];
    const getNeed = (g: KoinGet, param?: DiParam) => {
      if (g.type) need(b, g.type, cx, { qualifier: g.qualifier, name: param?.name, line: g.line });
      else if (param?.type && tcx) need(b, param.type, tcx, { qualifier: g.qualifier ?? qualifierOf(rAnns(param.anns, tcx)), name: param.name, line: g.line, textCx: cx });
    };
    if (def.allParams && tcx) {
      for (const p of params) {
        const pa = rAnns(p.anns, tcx);
        if (isKoinParam(pa)) continue;
        need(b, p.type, tcx, { qualifier: qualifierOf(pa), name: p.name, line: def.line, textCx: cx });
      }
    } else {
      def.args?.forEach((g, i) => g && getNeed(g, params[i]));
      for (const [name, g] of Object.entries(def.named ?? {})) getNeed(g, params.find((p) => p.name === name));
    }
    for (const g of def.gets) if (g.type) need(b, g.type, cx, { qualifier: g.qualifier, line: g.line });
  }

  // Koin lookups in classes and functions: one injection site per class (or file of functions).
  files.forEach(({ f, fi, declClass }, k) => {
    const sites = new Map<number, number>();
    for (const u of f.di?.koinUses ?? []) {
      if (!u.get.type) continue;
      let site = sites.get(u.owner);
      if (site === undefined) {
        const d = f.decls[u.owner];
        if (!d) continue;
        const ci = declClass[u.owner];
        const label = d.kind === 'file' ? d.name : shortName(d.fqn);
        site = addBinding({ k, kind: 'injection-site', role: 'consumer', frameworks: ['koin'], key: '', label, type: label, class: ci !== undefined && ci >= 0 ? ci : undefined, file: fi, line: d.line });
        sites.set(u.owner, site);
      }
      need(site, u.get.type, { f, fi, decl: u.owner }, { qualifier: u.get.qualifier, name: u.target, line: u.get.line });
    }
  });

  // ── Needs → providers ──
  const index = new Map<string, number[]>();
  bindings.forEach((b, i) => {
    if (b.role !== 'provider') return;
    for (const key of [b.key, ...(b.alsoKeys ?? [])]) {
      const l = index.get(key);
      if (l) l.push(i);
      else index.set(key, [i]);
    }
  });
  const componentFqns = new Set(containers.filter((c) => c.kind === 'component' || c.kind === 'subcomponent').map((c) => c.fqn));
  const usesHilt = containers.some((c) => c.kind === 'hilt-component');
  let needCount = 0;
  let unresolved = 0;
  for (const p of pending) {
    const b = bindings[p.binding]!;
    const { type, wrapper } = unwrap(p.type, p.cx, b.frameworks.includes('koin'));
    const c = canon(type, p.cx);
    if (c.key === '?' || c.key === '*') continue;
    const key = p.qualifier ? `${c.key}@${p.qualifier}` : c.key;
    const targets = (index.get(key) ?? []).filter((t) => t !== p.binding && bindings[t]!.frameworks.some((fw) => b.frameworks.includes(fw)));
    const n: DiNeed = { key, type: c.display, line: p.line, text: lineText(kOfFile.get(p.textCx.fi) ?? -1, p.line), targets };
    if (p.qualifier) n.qualifier = p.qualifier;
    if (wrapper) n.wrapper = wrapper;
    if (p.name) n.name = p.name;
    if (!targets.length) {
      const fqn = c.fqn ?? c.key;
      if (b.frameworks.includes('dagger') && (usesHilt && HILT_BUILTINS.has(fqn))) n.builtin = 'Hilt';
      else if (b.frameworks.includes('dagger') && (componentFqns.has(fqn) || fqn.startsWith('dagger.MembersInjector'))) n.builtin = 'Dagger';
      else if (b.frameworks.includes('koin') && KOIN_BUILTINS.has(fqn)) n.builtin = 'Koin';
      else unresolved++;
    }
    needCount++;
    b.needs.push(n);
  }
  for (const b of bindings) b.needs.sort((x, y) => x.line - y.line);

  const frameworks = [...new Set([...projectFw, ...containers.map((c) => c.framework), ...bindings.flatMap((b) => b.frameworks)])].sort() as DiFramework[];
  return {
    frameworks: bindings.length || containers.length ? frameworks : [],
    containers,
    bindings,
    stats: {
      providers: bindings.filter((b) => b.role === 'provider').length,
      consumers: bindings.filter((b) => b.role === 'consumer').length,
      needs: needCount,
      unresolved,
      ms: Math.round(performance.now() - t0),
    },
  };
}

const KOIN_DEF_KIND: Record<KoinDef['kind'], BindingKind> = {
  single: 'koin-single',
  factory: 'koin-factory',
  scoped: 'koin-scoped',
  viewModel: 'koin-viewmodel',
  worker: 'koin-worker',
  fragment: 'koin-fragment',
};

const KIND_LIFETIME: Partial<Record<BindingKind, string>> = {
  'koin-single': 'single',
  'koin-factory': 'factory',
  'koin-scoped': 'scoped',
  'koin-viewmodel': 'viewModel',
  'koin-worker': 'worker',
  'koin-fragment': 'fragment',
};

function koinMemberKind(anns: RAnn[]): BindingKind | undefined {
  for (const a of anns) {
    if (a.fw === 'dagger' || a.fw === 'other') continue;
    switch (a.local) {
      case 'Single':
      case 'Singleton':
        return 'koin-single';
      case 'Factory':
        return 'koin-factory';
      case 'Scoped':
        return 'koin-scoped';
      case 'KoinViewModel':
        return 'koin-viewmodel';
      case 'KoinWorker':
        return 'koin-worker';
    }
  }
  return undefined;
}
