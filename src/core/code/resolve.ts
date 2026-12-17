import type { Diagnostic, ProjectModel } from '@/core/model';
import type { FileFacts, ImportFacts, RefFacts } from './facts';
import type { CodeClass, CodeEdge, CodeEdgeKind, CodeFile, CodeModel, QualityUnit } from './model';
import { moduleLocator, placeFile } from './sourceSets';

/**
 * Names every Kotlin and Java file sees without an import. Unresolved references to these are dropped rather
 * than listed as outside classes: they are language basics, not dependencies.
 */
const BUILTINS = new Set([
  // kotlin.*, kotlin.collections.*, kotlin.ranges.*, kotlin.sequences.*, kotlin.text.*, kotlin.annotation.*, kotlin.jvm.*
  'Any', 'Nothing', 'Unit', 'String', 'CharSequence', 'Int', 'Long', 'Short', 'Byte', 'Double', 'Float', 'Boolean', 'Char', 'Number',
  'Array', 'IntArray', 'LongArray', 'ShortArray', 'ByteArray', 'DoubleArray', 'FloatArray', 'BooleanArray', 'CharArray',
  'UInt', 'ULong', 'UShort', 'UByte', 'List', 'MutableList', 'Map', 'MutableMap', 'Set', 'MutableSet', 'Collection',
  'MutableCollection', 'Iterable', 'MutableIterable', 'Iterator', 'MutableIterator', 'ListIterator', 'Sequence', 'Pair', 'Triple',
  'Result', 'Lazy', 'Comparable', 'Comparator', 'Enum', 'Annotation', 'Function', 'IntRange', 'LongRange', 'CharRange',
  'ClosedRange', 'Regex', 'StringBuilder', 'ArrayList', 'HashMap', 'HashSet', 'LinkedHashMap', 'LinkedHashSet', 'Map.Entry',
  'Throwable', 'Exception', 'Error', 'RuntimeException', 'IllegalStateException', 'IllegalArgumentException',
  'IndexOutOfBoundsException', 'NoSuchElementException', 'UnsupportedOperationException', 'NullPointerException',
  'ClassCastException', 'ArithmeticException', 'NumberFormatException', 'ConcurrentModificationException',
  'KotlinNullPointerException', 'UninitializedPropertyAccessException', 'NotImplementedError', 'AssertionError',
  'Deprecated', 'DeprecationLevel', 'ReplaceWith', 'Suppress', 'PublishedApi', 'OptIn', 'RequiresOptIn', 'Target',
  'Retention', 'Repeatable', 'MustBeDocumented', 'AnnotationTarget', 'AnnotationRetention', 'JvmStatic', 'JvmOverloads',
  'JvmField', 'JvmName', 'JvmInline', 'JvmSuppressWildcards', 'JvmWildcard', 'JvmDefault', 'Volatile', 'Transient',
  'Synchronized', 'Throws', 'Strictfp', 'Metadata', 'DslMarker', 'SinceKotlin', 'UnsafeVariance', 'ExperimentalStdlibApi',
  // java.lang.*
  'Object', 'Integer', 'Character', 'Void', 'Class', 'Math', 'StrictMath', 'System', 'Thread', 'Runnable', 'Override',
  'FunctionalInterface', 'SafeVarargs', 'SuppressWarnings', 'Cloneable', 'AutoCloseable', 'Iterable', 'StringBuffer',
  'InterruptedException', 'CloneNotSupportedException', 'ReflectiveOperationException', 'ClassNotFoundException',
  'SecurityException', 'IllegalAccessException', 'InstantiationException', 'NoSuchFieldException', 'NoSuchMethodException',
  'ArrayIndexOutOfBoundsException', 'StringIndexOutOfBoundsException', 'NegativeArraySizeException', 'ArrayStoreException',
  'OutOfMemoryError', 'StackOverflowError', 'LinkageError', 'ExceptionInInitializerError', 'ThreadLocal', 'Process',
  'ProcessBuilder', 'Runtime', 'Record', 'Process', 'ClassLoader', 'Package', 'StackTraceElement', 'Appendable', 'Readable',
]);

const CAPITALISED = /^[A-Z]/;

/** The parts of the project model the code graph needs. */
export type ModelInput = Pick<ProjectModel, 'modules' | 'edges' | 'builds'>;

interface Ctx {
  facts: FileFacts;
  fileIdx: number;
  /** Class index of the ref's owner. */
  owner: number;
}

/**
 * Builds the class graph from every file's facts: resolves each written name through nested classes, imports,
 * the same package, wildcard imports and fully-qualified names, then checks module dependencies against real use.
 */
export function resolveCode(model: ModelInput, all: FileFacts[], parseMs = 0): { code: CodeModel; diagnostics: Diagnostic[] } {
  const t0 = performance.now();
  const locate = moduleLocator(model.modules);
  const files: CodeFile[] = [];
  const classes: CodeClass[] = [];
  const facts: FileFacts[] = [];
  /** Per kept file: decl index → class index (nested decls map to their top-level class). */
  const declClass: number[][] = [];
  const byFqn = new Map<string, number[]>();
  const topFns = new Map<string, number[]>();
  const packages = new Set<string>();
  /** Per class: simple name → fqn of its nested declarations, for unqualified use inside it. */
  const nestedNames = new Map<number, Map<string, string>>();
  const idCount = new Map<string, number>();
  /** Class metrics: units (classes, nested classes, file facades), per kept file decl index → unit (-1: none). */
  const units: QualityUnit[] = [];
  const declUnit: number[][] = [];
  const unitByFqn = new Map<string, number[]>();

  const addFqn = (fqn: string, cls: number) => {
    const list = byFqn.get(fqn);
    if (list) {
      if (!list.includes(cls)) list.push(cls);
    } else byFqn.set(fqn, [cls]);
  };
  const uniqueId = (fqn: string) => {
    const n = (idCount.get(fqn) ?? 0) + 1;
    idCount.set(fqn, n);
    return n === 1 ? fqn : `${fqn}#${n}`;
  };

  for (const f of all) {
    const mod = locate(f.path);
    if (!mod) continue;
    const place = placeFile(f.path, mod);
    const fileIdx = files.length;
    files.push({
      path: f.path,
      module: mod.id,
      sourceSet: place.sourceSet,
      scope: place.scope,
      ...(place.variant?.length ? { variant: place.variant } : {}),
      lang: f.lang,
      package: f.package,
      loc: f.loc,
      ...(f.hasErrors ? { hasErrors: true } : {}),
    });
    facts.push(f);
    if (f.package) packages.add(f.package);
    const map: number[] = [];
    f.decls.forEach((d, i) => {
      if (d.outer === -1) {
        const idx = classes.length;
        classes.push({
          id: uniqueId(d.fqn),
          name: d.name,
          fqn: d.fqn,
          kind: d.kind,
          file: fileIdx,
          line: d.line,
          module: mod.id,
          package: f.package,
          annotations: d.annotations,
          nested: [],
          external: [],
        });
        map[i] = idx;
      } else {
        const top = map[d.outer]!;
        map[i] = top;
        classes[top]!.nested.push(d.name);
        let nm = nestedNames.get(top);
        if (!nm) nestedNames.set(top, (nm = new Map()));
        if (!nm.has(d.name)) nm.set(d.name, d.fqn);
      }
      addFqn(d.fqn, map[i]!);
    });
    const um: number[] = [];
    f.decls.forEach((d, i) => {
      const q = f.quality?.[i];
      if (!q || d.kind === 'typealias') return void (um[i] = -1);
      // A companion object is part of its outer class.
      if (q.companion && d.outer >= 0) return void (um[i] = um[d.outer]!);
      const parent = d.outer >= 0 ? um[d.outer]! : -1;
      const u: QualityUnit = {
        cls: map[i]!,
        name: parent >= 0 ? `${units[parent]!.name}.${d.name}` : d.name,
        parent,
        kind: d.kind,
        line: d.line,
        endLine: q.endLine,
        loc: q.loc,
        nof: q.nof,
        nosf: q.nosf,
        nom: q.nom,
        nosm: q.nosm,
        norm: q.norm,
        wmc: q.wmc,
        maxCc: q.maxCc,
        rfc: q.rfc,
        ...(q.lcom4 !== undefined ? { lcom4: q.lcom4 } : {}),
        methods: q.methods,
      };
      um[i] = units.length;
      units.push(u);
      const list = unitByFqn.get(d.fqn);
      if (list) list.push(um[i]!);
      else unitByFqn.set(d.fqn, [um[i]!]);
    });
    declUnit.push(um);
    const facade = f.decls.findIndex((d) => d.kind === 'file');
    if (facade >= 0) for (const fn of f.topLevel) {
      const key = f.package ? `${f.package}.${fn}` : fn;
      const list = topFns.get(key);
      if (list) list.push(map[facade]!);
      else topFns.set(key, [map[facade]!]);
    }
    declClass.push(map);
  }

  // R and BuildConfig exist for every Android module with a namespace; code uses them without them being in source.
  for (const m of model.modules) {
    if (!m.namespace) continue;
    packages.add(m.namespace);
    for (const name of ['R', 'BuildConfig']) {
      const fqn = `${m.namespace}.${name}`;
      if (byFqn.has(fqn)) continue;
      const idx = classes.length;
      classes.push({ id: uniqueId(fqn), name, fqn, kind: 'generated', file: -1, line: 0, module: m.id, package: m.namespace, annotations: [], nested: [], external: [] });
      addFqn(fqn, idx);
    }
  }

  // Module dependencies, for choosing between same-named classes and for the checks below.
  const deps = new Map<string, Set<string>>();
  for (const e of model.edges) {
    if (e.target !== 'module') continue;
    let s = deps.get(e.from);
    if (!s) deps.set(e.from, (s = new Set()));
    s.add(e.to);
  }

  const edgeMap = new Map<string, CodeEdge>();
  const externals = new Map<number, Map<string, Set<string>>>();
  let references = 0;
  let resolved = 0;
  let external = 0;

  const addEdge = (from: number, to: number, kind: CodeEdgeKind, r: RefFacts, text: string, inferred: boolean) => {
    if (from === to) return;
    const key = `${from}>${to}`;
    const e = edgeMap.get(key);
    if (e) {
      if (!e.kinds.includes(kind)) e.kinds.push(kind);
      e.count += r.count;
      if (r.line < e.line) {
        e.line = r.line;
        e.text = text;
      }
      if (!inferred) delete e.inferred;
    } else edgeMap.set(key, { from, to, kinds: [kind], count: r.count, line: r.line, text, ...(inferred ? { inferred: true } : {}) });
  };

  const addExternal = (owner: number, pkg: string, name: string) => {
    let m = externals.get(owner);
    if (!m) externals.set(owner, (m = new Map()));
    let s = m.get(pkg);
    if (!s) m.set(pkg, (s = new Set()));
    s.add(name);
  };

  /** Prefers classes in the same module and source set, then the same module, then modules it depends on. */
  const pick = (cands: number[], ctx: Ctx): number[] => {
    if (cands.length < 2) return cands;
    const file = files[ctx.fileIdx]!;
    const rank = (c: number) => {
      const cl = classes[c]!;
      if (cl.module === file.module) {
        const cf = cl.file >= 0 ? files[cl.file]! : undefined;
        return !cf || cf.sourceSet === file.sourceSet || cf.sourceSet === 'main' ? 0 : 1;
      }
      return deps.get(file.module)?.has(cl.module) ? 2 : 3;
    };
    let best = 4;
    for (const c of cands) best = Math.min(best, rank(c));
    return cands.filter((c) => rank(c) === best);
  };

  /** Follows `.Inner` segments as far as they are known declarations. */
  const extend = (base: string, rest: string[]): string => {
    let fqn = base;
    for (const seg of rest) {
      const next = `${fqn}.${seg}`;
      if (!byFqn.has(next)) break;
      fqn = next;
    }
    return fqn;
  };

  const importFor = (imports: ImportFacts[], simple: string) =>
    imports.find((i) => !i.wildcard && (i.alias ?? i.name.slice(i.name.lastIndexOf('.') + 1)) === simple);

  /** What a written name refers to: classes in the project (`fqn` when found by name), an outside class, or nothing. */
  type Lookup = { targets: number[]; fqn?: string } | { pkg: string; display: string } | undefined;

  for (let fi = 0; fi < facts.length; fi++) {
    const f = facts[fi]!;
    const map = declClass[fi]!;
    const um = declUnit[fi]!;
    const wildcards = f.imports.filter((i) => i.wildcard);
    const nestedUses = new Map<number, Set<number>>();
    const nestedLib = new Map<number, Set<string>>();
    for (const r of f.refs) {
      references += r.count;
      const owner = map[r.owner]!;
      const res = lookup(r.kind, r.name, { facts: f, fileIdx: fi, owner });
      if (!res) continue;
      if ('targets' in res) {
        resolved += r.count;
        const text = f.lines[r.line] ?? '';
        for (const t of res.targets) addEdge(owner, t, res.fqn && r.kind !== 'call' ? edgeKind(r, classes[owner]!, classes[t]!) : 'uses', r, text, res.targets.length > 1);
      } else {
        external += r.count;
        addExternal(owner, res.pkg, res.display);
      }
      // Coupling of nested classes, from the uses made inside them.
      for (const d of r.inner ?? []) {
        const u = um[d] ?? -1;
        if (u < 0 || units[u]!.parent < 0) continue;
        if ('targets' in res) {
          let s = nestedUses.get(u);
          if (!s) nestedUses.set(u, (s = new Set()));
          for (const t of res.targets) if (t !== owner) s.add(t);
        } else {
          let s = nestedLib.get(u);
          if (!s) nestedLib.set(u, (s = new Set()));
          s.add(`${res.pkg}.${res.display}`);
        }
      }
    }
    for (const [u, s] of nestedUses) if (s.size) units[u]!.uses = [...s].sort((a, b) => a - b);
    for (const [u, s] of nestedLib) units[u]!.libUses = s.size;

    // Supertypes of every class, nested ones included, for inheritance depth and children.
    f.decls.forEach((_, i) => {
      const u = um[i] ?? -1;
      const q = f.quality?.[i];
      if (u < 0 || !q || q.companion) return;
      const unit = units[u]!;
      for (const s of q.supers) {
        const res = lookup('type', s.name, { facts: f, fileIdx: fi, owner: map[i]! });
        const cands = res && 'targets' in res && res.fqn ? unitByFqn.get(res.fqn) : undefined;
        const target = cands?.find((c) => classes[units[c]!.cls]!.module === classes[unit.cls]!.module) ?? cands?.[0];
        if (target === undefined || target === u) {
          if (s.extends) unit.extExtends = true;
          continue;
        }
        const isClass = s.extends ?? units[target]!.kind !== 'interface';
        if (isClass && unit.superClass === undefined && units[target]!.kind !== 'interface') unit.superClass = target;
        else if (!(unit.interfaces ??= []).includes(target)) unit.interfaces.push(target);
      }
    });

    function lookup(kind: RefFacts['kind'], name: string, ctx: Ctx): Lookup {
      const segs = name.split('.');
      const head = segs[0]!;

      if (kind === 'call') {
        const targets = resolveCall(head);
        return targets.length ? { targets: pick(targets, ctx) } : undefined;
      }

      let fqn: string | undefined;
      const nested = nestedNames.get(ctx.owner)?.get(head);
      const imp = importFor(f.imports, head);
      if (nested) fqn = nested;
      else if (imp && byFqn.has(imp.name)) fqn = imp.name;
      else if (byFqn.has(f.package ? `${f.package}.${head}` : head) && !imp) fqn = f.package ? `${f.package}.${head}` : head;
      else if (!imp) {
        for (const w of wildcards) {
          const cand = `${w.name}.${head}`;
          if (byFqn.has(cand)) {
            fqn = cand;
            break;
          }
        }
      }
      if (!fqn && !imp && segs.length > 1 && !CAPITALISED.test(head)) {
        // Fully-qualified use: com.x.Foo.bar
        for (let i = segs.length; i > 1; i--) {
          const cand = segs.slice(0, i).join('.');
          if (byFqn.has(cand)) {
            fqn = cand;
            segs.splice(0, i, cand);
            break;
          }
        }
      }

      if (fqn) {
        const full = extend(fqn, segs.slice(1));
        return { targets: pick(byFqn.get(full)!, ctx), fqn: full };
      }

      // `HomeHeader()`, `AppButton()`: capitalised calls are often top-level (Composable) functions, not classes.
      if (kind === 'expr' && segs.length === 1) {
        const fns = resolveCall(head);
        if (fns.length) return { targets: pick(fns, ctx) };
      }

      // Outside the project.
      const display = segs.find((s) => CAPITALISED.test(s)) ?? head;
      let pkg: string | undefined;
      if (imp) {
        const parts = imp.name.split('.');
        const firstCap = parts.findIndex((s) => CAPITALISED.test(s));
        pkg = parts.slice(0, firstCap >= 0 ? firstCap : parts.length - 1).join('.');
      } else if (!CAPITALISED.test(head)) {
        const firstCap = segs.findIndex((s) => CAPITALISED.test(s));
        if (firstCap < 0) return undefined;
        pkg = segs.slice(0, firstCap).join('.');
      } else if (BUILTINS.has(head)) {
        return undefined;
      } else {
        const outside = wildcards.filter((w) => !packages.has(w.name));
        if (outside.length === 1) {
          const parts = outside[0]!.name.split('.');
          const firstCap = parts.findIndex((s) => CAPITALISED.test(s));
          pkg = parts.slice(0, firstCap >= 0 ? firstCap : parts.length).join('.');
        } else pkg = '';
      }
      return { pkg, display };
    }

    function resolveCall(name: string): number[] {
      const imp = importFor(f.imports, name);
      if (imp) {
        const fns = topFns.get(imp.name);
        if (fns) return fns;
        if (imp.isStatic) {
          const cls = imp.name.slice(0, imp.name.lastIndexOf('.'));
          return byFqn.get(cls) ?? [];
        }
        return byFqn.get(imp.name) ?? [];
      }
      const same = topFns.get(f.package ? `${f.package}.${name}` : name);
      if (same) return same;
      for (const w of wildcards) {
        const fns = topFns.get(`${w.name}.${name}`);
        if (fns) return fns;
      }
      return [];
    }
  }

  for (const [owner, m] of externals) {
    classes[owner]!.external = [...m]
      .map(([pkg, names]) => ({ package: pkg, names: [...names].sort() }))
      .sort((a, b) => (a.package === '' ? 1 : b.package === '' ? -1 : a.package.localeCompare(b.package)));
  }

  const edges = [...edgeMap.values()];
  const code: CodeModel = {
    files,
    classes,
    edges,
    ...(units.length ? { quality: units } : {}),
    stats: {
      filesWithErrors: files.filter((f) => f.hasErrors).length,
      references,
      resolved,
      external,
      parseMs: Math.round(parseMs),
      resolveMs: Math.round(performance.now() - t0),
    },
  };
  return { code, diagnostics: moduleChecks(model, code) };
}

function edgeKind(r: RefFacts, from: CodeClass, to: CodeClass): CodeEdgeKind {
  switch (r.kind) {
    case 'extends':
    case 'implements':
      return r.kind;
    case 'supertype':
      return to.kind === 'interface' && from.kind !== 'interface' ? 'implements' : 'extends';
    case 'annotation':
      return 'annotation';
    default:
      return 'uses';
  }
}

/** Configurations whose classes are on the compile classpath of the declaring module's code. */
const COMPILE_CATEGORIES = new Set(['api', 'implementation', 'compileOnly']);

/**
 * Compares code use with declared module dependencies:
 * - a class using a class from a module its module does not depend on directly;
 * - a declared module dependency no code refers to.
 */
export function moduleChecks(model: ModelInput, code: CodeModel): Diagnostic[] {
  const out: Diagnostic[] = [];
  const roles = new Map(model.builds.map((b) => [b.name, b.role]));
  const buildLogic = new Set(model.modules.filter((m) => roles.get(m.build) === 'plugin' || roles.get(m.build) === 'buildSrc').map((m) => m.id));
  const name = (id: string) => model.modules.find((m) => m.id === id)?.path ?? id;

  const moduleEdges = model.edges.filter((e) => e.target === 'module' && COMPILE_CATEGORIES.has(e.config.category) && !e.platform);
  const declared = (from: string, to: string, scope: string) =>
    moduleEdges.some((e) => e.from === from && e.to === to && (e.config.scope === 'main' || e.config.scope === scope));

  // Modules reachable through `api` declarations (what Gradle puts on the compile classpath transitively).
  const apiOf = new Map<string, string[]>();
  for (const e of moduleEdges) {
    if (e.config.category !== 'api' || e.config.scope !== 'main') continue;
    const l = apiOf.get(e.from) ?? [];
    l.push(e.to);
    apiOf.set(e.from, l);
  }
  const viaApi = (from: string, to: string, scope: string): string | undefined => {
    for (const first of moduleEdges) {
      if (first.from !== from || (first.config.scope !== 'main' && first.config.scope !== scope)) continue;
      const seen = new Set([first.to]);
      const queue = [first.to];
      while (queue.length) {
        const cur = queue.shift()!;
        for (const nxt of apiOf.get(cur) ?? []) {
          if (nxt === to) return first.to;
          if (!seen.has(nxt)) {
            seen.add(nxt);
            queue.push(nxt);
          }
        }
      }
    }
    return undefined;
  };

  // 1. Undeclared use, one finding per (module, used module, scope).
  const pairs = new Map<string, { from: string; to: string; scope: string; count: number; edge: CodeEdge }>();
  for (const e of code.edges) {
    const a = code.classes[e.from]!;
    const b = code.classes[e.to]!;
    if (a.module === b.module || buildLogic.has(a.module) || buildLogic.has(b.module)) continue;
    const scope = code.files[a.file]!.scope;
    const key = `${a.module}>${b.module}>${scope}`;
    const p = pairs.get(key);
    if (p) p.count += e.count;
    else pairs.set(key, { from: a.module, to: b.module, scope, count: e.count, edge: e });
  }
  for (const p of pairs.values()) {
    if (declared(p.from, p.to, p.scope)) continue;
    const a = code.classes[p.edge.from]!;
    const b = code.classes[p.edge.to]!;
    const through = viaApi(p.from, p.to, p.scope);
    const where = p.scope === 'main' ? '' : ` (${p.scope} code)`;
    const refs = `${p.count} reference${p.count === 1 ? '' : 's'}`;
    out.push({
      severity: 'warning',
      code: 'undeclared-module-use',
      message: through
        ? `${name(p.from)}${where} uses ${name(p.to)} (${refs}, e.g. ${a.name} → ${b.name}) but only gets it through the api dependency of ${name(through)}. Declare it directly so a change in ${name(through)} can't break the build.`
        : `${name(p.from)}${where} uses ${name(p.to)} (${refs}, e.g. ${a.name} → ${b.name}) without a dependency on it that we could find. The build may rely on something we can't read statically, or the class match is wrong.`,
      modules: [p.from, p.to],
      evidence: { file: code.files[a.file]!.path, line: p.edge.line, text: p.edge.text },
    });
  }

  // 2. Declared module dependencies no code refers to.
  const used = new Map<string, Set<string>>();
  const filesOf = new Map<string, Set<string>>();
  for (const f of code.files) {
    let s = filesOf.get(f.module);
    if (!s) filesOf.set(f.module, (s = new Set()));
    s.add(f.scope);
  }
  const classesIn = new Set(code.classes.map((c) => c.module));
  for (const e of code.edges) {
    const a = code.classes[e.from]!;
    const b = code.classes[e.to]!;
    if (a.module === b.module) continue;
    const scope = code.files[a.file]!.scope;
    const key = `${a.module}>${b.module}`;
    let s = used.get(key);
    if (!s) used.set(key, (s = new Set()));
    s.add(scope);
  }
  for (const e of moduleEdges) {
    if (buildLogic.has(e.from) || buildLogic.has(e.to) || e.from === e.to) continue;
    const scopes = filesOf.get(e.from);
    // No code on either side (or none in the scope that could use it): nothing to judge by.
    if (!scopes || !classesIn.has(e.to)) continue;
    if (e.config.scope !== 'main' && !scopes.has(e.config.scope)) continue;
    const u = used.get(`${e.from}>${e.to}`);
    const isUsed = u && (e.config.scope === 'main' ? u.size > 0 : u.has(e.config.scope));
    if (isUsed) continue;
    const indirect = !!e.via?.length || e.confidence === 'inferred';
    out.push({
      severity: indirect ? 'info' : 'warning',
      code: 'possibly-unused-dependency',
      message: `${name(e.from)} declares ${e.configuration}(${name(e.to)}) but no Java or Kotlin code in ${name(e.from)}${e.config.scope === 'main' ? '' : ` (${e.config.scope})`} refers to it. Possibly unused: use from XML layouts, resources, reflection or dependency injection alone isn't checked.${e.via?.length ? ` Added by ${e.via.map((v) => v.name).join(' → ')}.` : ''}`,
      modules: [e.from, e.to],
      evidence: e.evidence,
    });
  }
  return out;
}
