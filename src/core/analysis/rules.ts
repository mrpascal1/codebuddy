import type { Scope } from '@/core/gradle/config';
import { packageNodeId } from '@/core/graph/codeGraph';
import { buildLogicIds } from '@/core/graph/moduleGraph';
import type { Diagnostic, DiagnosticLink, Evidence, ProjectModel, Severity } from '@/core/model';

/**
 * Architecture rules. Nothing is stored in the browser, so rules live in the session, in the JSON snapshot and in a
 * rules file of their own.
 *
 * Patterns are globs over segments: module paths split on `:`, packages and classes on `.`. `*` matches within one
 * segment (`:feature:*`, `feature-*`), `**` matches any number of segments, including none (`:core:**`,
 * `**.domain.**`). Library patterns are `group:name` globs where `*` matches anything but `:` (`com.squareup.*:*`).
 */
export type RuleKind = 'module-deps' | 'imports' | 'module-libraries' | 'layers';

/** `deny`: the matched dependencies are not allowed. `only`: nothing else is allowed. */
export type RuleMode = 'deny' | 'only';

interface RuleBase {
  id: string;
  name: string;
  enabled: boolean;
  severity: Severity;
  /** Which dependencies / source sets are checked. */
  scopes: Scope[];
  description?: string;
}

/** Module → module, package/class → package/class, module → library. */
export interface MatchRule extends RuleBase {
  kind: 'module-deps' | 'imports' | 'module-libraries';
  from: string[];
  mode: RuleMode;
  to: string[];
}

export interface Layer {
  name: string;
  /** Module patterns. */
  modules: string[];
}

/** Ordered top to bottom: a module may only depend on modules in its own layer (if allowed) or the layers below. */
export interface LayersRule extends RuleBase {
  kind: 'layers';
  layers: Layer[];
  sameLayer: 'allow' | 'deny';
}

export type ArchRule = MatchRule | LayersRule;

export const RULE_KIND_LABEL: Record<RuleKind, string> = {
  'module-deps': 'Module → module',
  imports: 'Package / class use',
  'module-libraries': 'Module → library',
  layers: 'Layers',
};

/** Always allowed in `only` import rules: the Java and Kotlin standard libraries. */
export const STANDARD_LIBRARY = ['java.**', 'kotlin.**'];

// ── Patterns ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Compiled {
  segs: (RegExp | '**')[];
}

const cache = new Map<string, Compiled>();

function compile(pattern: string, sep: string): Compiled {
  const key = `${sep}${pattern}`;
  let c = cache.get(key);
  if (c) return c;
  const raw = sep === ':' ? pattern.trim().replace(/^:/, '') : pattern.trim();
  const segs = raw === '' ? [] : raw.split(sep);
  c = {
    segs: segs.map((s) => (s === '**' ? '**' : new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`))),
  };
  cache.set(key, c);
  return c;
}

function matchSegs(p: Compiled['segs'], i: number, s: string[], j: number): boolean {
  if (i === p.length) return j === s.length;
  const seg = p[i]!;
  if (seg === '**') {
    for (let k = j; k <= s.length; k++) if (matchSegs(p, i + 1, s, k)) return true;
    return false;
  }
  return j < s.length && seg.test(s[j]!) && matchSegs(p, i + 1, s, j + 1);
}

/** Whether a module (by Gradle path, or `build|path` for included builds) matches a pattern. */
export function matchModule(pattern: string, module: { path: string; build: string }): boolean {
  let p = pattern.trim();
  if (p.includes('|')) {
    const [build, rest] = p.split('|', 2) as [string, string];
    if (!compile(build, '/').segs.every((r) => r === '**' || r.test(module.build))) return false;
    p = rest;
  } else if (module.build && !p.startsWith('**')) {
    // Without a build name, patterns only match modules of the main build (except catch-alls).
    return false;
  }
  return matchSegs(compile(p, ':').segs, 0, module.path.replace(/^:/, '').split(':').filter(Boolean), 0);
}

/** Whether a package or fully-qualified class name matches a pattern. */
export function matchName(pattern: string, name: string): boolean {
  return matchSegs(compile(pattern, '.').segs, 0, name ? name.split('.') : [], 0);
}

/** A class matches when its package or its fully-qualified name does. */
const matchClass = (patterns: string[], pkg: string, fqn: string) => patterns.some((p) => matchName(p, pkg) || matchName(p, fqn));

export function matchLibrary(pattern: string, id: string): boolean {
  const p = pattern.trim();
  const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^:]*').replace(/\u0000/g, '.*').replace(/\?/g, '.')}$`);
  return re.test(id) || (!p.includes(':') && re.test(id.slice(0, id.indexOf(':'))));
}

// ── Evaluation ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RuleResult {
  rule: ArchRule;
  violations: Diagnostic[];
}

/** Checks every enabled rule. Rules are written by hand, so a rule that can't be read is skipped, never thrown. */
export function evaluateRules(model: ProjectModel, rules: ArchRule[]): RuleResult[] {
  const ctx = new Ctx(model);
  return rules.map((rule) => ({ rule, violations: rule.enabled ? ctx.check(rule) : [] }));
}

/** What a rule's patterns match, for the editor's live preview. */
export interface RulePreview {
  /** Per pattern list (from / to / each layer): how many things match and a few of them. */
  lists: { count: number; sample: string[]; noun: string }[];
}

export function previewRule(model: ProjectModel, rule: ArchRule): RulePreview {
  const ctx = new Ctx(model);
  const lists: RulePreview['lists'] = [];
  const add = (items: string[], noun: string) => lists.push({ count: items.length, sample: items.slice(0, 6), noun });
  if (rule.kind === 'layers') {
    for (const l of rule.layers) add(ctx.modules.filter((m) => l.modules.some((p) => matchModule(p, m))).map((m) => m.id), 'module');
    return { lists };
  }
  const mods = (ps: string[]) => ctx.modules.filter((m) => ps.some((p) => matchModule(p, m))).map((m) => m.id);
  if (rule.kind === 'module-deps') {
    add(mods(rule.from), 'module');
    add(mods(rule.to), 'module');
  } else if (rule.kind === 'module-libraries') {
    add(mods(rule.from), 'module');
    add(model.libraries.filter((l) => rule.to.some((p) => matchLibrary(p, l.id))).map((l) => l.id), 'library');
  } else {
    add(ctx.packages().filter((p) => rule.from.some((x) => matchName(x, p))), 'package');
    const ext = new Set<string>();
    for (const c of model.code?.classes ?? []) for (const u of c.external) ext.add(u.package);
    add([...new Set([...ctx.packages(), ...ext])].filter((p) => rule.to.some((x) => matchName(x, p))).sort(), 'package');
  }
  return { lists };
}

class Ctx {
  logic: Set<string>;
  modules: { id: string; path: string; build: string }[];
  private byId: Map<string, { id: string; path: string; build: string }>;
  private pkgs?: string[];

  constructor(private model: ProjectModel) {
    this.logic = buildLogicIds(model);
    this.modules = model.modules.filter((m) => !this.logic.has(m.id) && m.kind !== 'root');
    this.byId = new Map(model.modules.map((m) => [m.id, m]));
  }

  packages(): string[] {
    this.pkgs ??= [...new Set((this.model.code?.classes ?? []).filter((c) => c.file >= 0).map((c) => c.package))].sort();
    return this.pkgs;
  }

  private mod = (id: string) => this.byId.get(id) ?? { id, path: id, build: '' };
  private name = (id: string) => (this.byId.get(id)?.path === id || !this.byId.get(id)?.build ? id : `${this.byId.get(id)!.build} ${this.byId.get(id)!.path}`);

  check(rule: ArchRule): Diagnostic[] {
    if (rule.kind === 'layers') return this.layers(rule);
    if (!rule.from.length) return [];
    if (rule.kind === 'imports') return this.imports(rule);
    return this.moduleEdges(rule);
  }

  private violation(rule: ArchRule, message: string, modules: string[], evidence: Evidence | undefined, links: DiagnosticLink[]): Diagnostic {
    return { severity: rule.severity, code: 'rule-violation', rule: rule.id, message: `${rule.name}: ${message}`, modules, ...(evidence ? { evidence } : {}), links };
  }

  private moduleEdges(rule: MatchRule): Diagnostic[] {
    const byPair = new Map<string, { from: string; to: string; configs: Set<string>; ev: Evidence }>();
    const libs = rule.kind === 'module-libraries';
    for (const e of this.model.edges) {
      if (e.target !== (libs ? 'library' : 'module') || e.from === e.to || !rule.scopes.includes(e.config.scope)) continue;
      if (this.logic.has(e.from) || this.logic.has(e.to)) continue;
      if (!rule.from.some((p) => matchModule(p, this.mod(e.from)))) continue;
      const hit = libs ? rule.to.some((p) => matchLibrary(p, e.to)) : rule.to.some((p) => matchModule(p, this.mod(e.to)));
      if (rule.mode === 'deny' ? !hit : hit) continue;
      // `only` rules never forbid a module's own group: from-patterns are allowed targets too.
      if (rule.mode === 'only' && !libs && rule.from.some((p) => matchModule(p, this.mod(e.to)))) continue;
      const key = `${e.from}\u0000${e.to}`;
      const v = byPair.get(key) ?? byPair.set(key, { from: e.from, to: e.to, configs: new Set(), ev: e.evidence }).get(key)!;
      v.configs.add(e.configuration);
    }
    return [...byPair.values()].map((v) => {
      const what = libs ? `uses library ${v.to}` : `depends on ${this.name(v.to)}`;
      const why = rule.mode === 'only' ? ` (not in the allowed list)` : '';
      return this.violation(rule, `${this.name(v.from)} ${what} through ${[...v.configs].join(', ')}${why}.`, libs ? [v.from] : [v.from, v.to], v.ev, [
        { view: 'module', id: v.from, label: this.name(v.from) },
        ...(libs ? [] : [{ view: 'module' as const, id: v.to, label: this.name(v.to) }]),
      ]);
    });
  }

  private layers(rule: LayersRule): Diagnostic[] {
    const layerOf = new Map<string, number>();
    for (const m of this.modules) {
      const i = rule.layers.findIndex((l) => l.modules.some((p) => matchModule(p, m)));
      if (i >= 0) layerOf.set(m.id, i);
    }
    const byPair = new Map<string, { from: string; to: string; configs: Set<string>; ev: Evidence; up: boolean }>();
    for (const e of this.model.edges) {
      if (e.target !== 'module' || e.from === e.to || !rule.scopes.includes(e.config.scope)) continue;
      const a = layerOf.get(e.from);
      const b = layerOf.get(e.to);
      if (a === undefined || b === undefined) continue;
      if (b > a || (b === a && rule.sameLayer === 'allow')) continue;
      const key = `${e.from}\u0000${e.to}`;
      const v = byPair.get(key) ?? byPair.set(key, { from: e.from, to: e.to, configs: new Set(), ev: e.evidence, up: b < a }).get(key)!;
      v.configs.add(e.configuration);
    }
    return [...byPair.values()].map((v) => {
      const la = rule.layers[layerOf.get(v.from)!]!.name;
      const lb = rule.layers[layerOf.get(v.to)!]!.name;
      const msg = v.up
        ? `${this.name(v.from)} (${la}) depends on ${this.name(v.to)} (${lb}), a layer above it, through ${[...v.configs].join(', ')}.`
        : `${this.name(v.from)} and ${this.name(v.to)} are both in ${la}, whose modules must not depend on each other (${[...v.configs].join(', ')}).`;
      return this.violation(rule, msg, [v.from, v.to], v.ev, [
        { view: 'module', id: v.from, label: this.name(v.from) },
        { view: 'module', id: v.to, label: this.name(v.to) },
      ]);
    });
  }

  private imports(rule: MatchRule): Diagnostic[] {
    const code = this.model.code;
    if (!code) return [];
    const okFile = code.files.map((f) => rule.scopes.includes(f.scope) && !this.logic.has(f.module));
    const isFrom = code.classes.map((c) => c.file >= 0 && okFile[c.file]! && matchClass(rule.from, c.package, c.fqn));
    const allowed = (pkg: string, fqn: string) => {
      const hit = matchClass(rule.to, pkg, fqn);
      if (rule.mode === 'deny') return !hit;
      return hit || matchClass(rule.from, pkg, fqn) || matchClass(STANDARD_LIBRARY, pkg, fqn);
    };
    // One finding per (package, used package).
    const byPair = new Map<string, { fromPkg: string; module: string; toPkg: string; toModule?: string; names: Set<string>; count: number; ev: Evidence; link: DiagnosticLink }>();
    const add = (ci: number, toPkg: string, toModule: string | undefined, name: string, count: number, ev: Evidence, link: DiagnosticLink) => {
      const c = code.classes[ci]!;
      const key = `${c.module}|${c.package}\u0000${toModule ?? ''}|${toPkg}`;
      const v = byPair.get(key) ?? byPair.set(key, { fromPkg: c.package, module: c.module, toPkg, toModule, names: new Set(), count: 0, ev, link }).get(key)!;
      v.names.add(name);
      v.count += count;
    };
    for (const e of code.edges) {
      if (!isFrom[e.from]) continue;
      const b = code.classes[e.to]!;
      if (e.from === e.to || allowed(b.package, b.fqn)) continue;
      const a = code.classes[e.from]!;
      add(e.from, b.package, b.module, `${a.name} → ${b.name}`, e.count, { file: code.files[a.file]!.path, line: e.line, text: e.text }, { view: 'code', id: `c:${e.from}`, label: a.name });
    }
    code.classes.forEach((c, ci) => {
      if (!isFrom[ci]) return;
      for (const u of c.external) {
        const bad = u.names.filter((n) => !allowed(u.package, u.package ? `${u.package}.${n}` : n));
        if (!bad.length) continue;
        const shown = bad.map((n) => (u.package ? `${u.package}.${n}` : n));
        add(ci, u.package, undefined, `${c.name} → ${bad.join(', ')}`, bad.length, { file: code.files[c.file]!.path, line: c.line, text: `uses ${shown.slice(0, 3).join(', ')}${shown.length > 3 ? '…' : ''}` }, { view: 'code', id: `c:${ci}`, label: c.name });
      }
    });
    return [...byPair.values()].map((v) => {
      const target = v.toModule ? `${v.toPkg || '(default package)'} in ${this.name(v.toModule)}` : v.toPkg || 'a class outside any package';
      const ex = [...v.names];
      return this.violation(
        rule,
        `${v.fromPkg || '(default package)'} in ${this.name(v.module)} uses ${target} (${v.count} reference${v.count === 1 ? '' : 's'}, e.g. ${ex.slice(0, 2).join('; ')}${ex.length > 2 ? '…' : ''}).`,
        [...new Set([v.module, ...(v.toModule ? [v.toModule] : [])])],
        v.ev,
        [{ view: 'code', id: packageNodeId(v.module, v.fromPkg), label: v.fromPkg || '(default package)' }, v.link],
      );
    });
  }
}

// ── Reading and writing ───────────────────────────────────────────────────────────────────────────────────────────

export const RULES_FORMAT = 'codebuddy-rules';
export const RULES_VERSION = 1;

export interface RulesFile {
  format: typeof RULES_FORMAT;
  version: number;
  rules: ArchRule[];
}

export function rulesFile(rules: ArchRule[]): RulesFile {
  return { format: RULES_FORMAT, version: RULES_VERSION, rules };
}

const SCOPES: Scope[] = ['main', 'test', 'androidTest', 'testFixtures', 'other'];
const SEVERITIES: Severity[] = ['error', 'warning', 'info'];
const KINDS: RuleKind[] = ['module-deps', 'imports', 'module-libraries', 'layers'];

let seq = 0;
export const newRuleId = () => `r${Date.now().toString(36)}${(seq++).toString(36)}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strList = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.map((x) => (x as string).trim()).filter(Boolean) : undefined);

/** Reads rules written by hand or loaded from a file. Errors name the rule and field so they can be fixed. */
export function parseRules(data: unknown): { rules: ArchRule[]; errors: string[] } {
  const errors: string[] = [];
  const list = isObj(data) && Array.isArray(data.rules) ? data.rules : data;
  if (isObj(data) && data.format !== undefined && data.format !== RULES_FORMAT) return { rules: [], errors: ['This file is not a CodeBuddy rules file.'] };
  if (isObj(data) && typeof data.version === 'number' && data.version > RULES_VERSION) {
    return { rules: [], errors: [`These rules were saved by a newer CodeBuddy (format ${data.version}).`] };
  }
  if (!Array.isArray(list)) return { rules: [], errors: ['Expected a list of rules: [ { "kind": …, … } ].'] };
  const rules: ArchRule[] = [];
  const ids = new Set<string>();
  list.forEach((r, i) => {
    const at = `Rule ${i + 1}${isObj(r) && typeof r.name === 'string' && r.name ? ` ("${r.name}")` : ''}`;
    if (!isObj(r)) return errors.push(`${at}: must be an object.`);
    if (!KINDS.includes(r.kind as RuleKind)) return errors.push(`${at}: "kind" must be one of ${KINDS.map((k) => `"${k}"`).join(', ')}.`);
    const severity = r.severity === undefined ? 'error' : r.severity;
    if (!SEVERITIES.includes(severity as Severity)) return errors.push(`${at}: "severity" must be "error", "warning" or "info".`);
    const scopes = r.scopes === undefined ? ['main'] : strList(r.scopes);
    if (!scopes || !scopes.length || scopes.some((s) => !SCOPES.includes(s as Scope))) return errors.push(`${at}: "scopes" must list some of ${SCOPES.map((s) => `"${s}"`).join(', ')}.`);
    let id = typeof r.id === 'string' && r.id ? r.id : newRuleId();
    while (ids.has(id)) id = newRuleId();
    ids.add(id);
    const base: RuleBase = {
      id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : RULE_KIND_LABEL[r.kind as RuleKind],
      enabled: r.enabled === undefined ? true : r.enabled === true,
      severity: severity as Severity,
      scopes: scopes as Scope[],
      ...(typeof r.description === 'string' && r.description ? { description: r.description } : {}),
    };
    if (r.kind === 'layers') {
      if (!Array.isArray(r.layers) || r.layers.length < 2) return errors.push(`${at}: "layers" needs at least two layers, top first.`);
      const layers: Layer[] = [];
      for (const [li, l] of (r.layers as unknown[]).entries()) {
        const mods = isObj(l) ? strList(l.modules) : undefined;
        if (!isObj(l) || !mods || !mods.length) return errors.push(`${at}: layer ${li + 1} needs "modules", a list of module patterns.`);
        layers.push({ name: typeof l.name === 'string' && l.name.trim() ? l.name.trim() : `Layer ${li + 1}`, modules: mods });
      }
      if (r.sameLayer !== undefined && r.sameLayer !== 'allow' && r.sameLayer !== 'deny') return errors.push(`${at}: "sameLayer" must be "allow" or "deny".`);
      rules.push({ ...base, kind: 'layers', layers, sameLayer: r.sameLayer === 'deny' ? 'deny' : 'allow' });
      return;
    }
    const from = strList(r.from);
    const to = strList(r.to);
    if (!from || !from.length) return errors.push(`${at}: "from" must be a list of patterns.`);
    if (!to || !to.length) return errors.push(`${at}: "to" must be a list of patterns.`);
    const mode = r.mode === undefined ? 'deny' : r.mode;
    if (mode !== 'deny' && mode !== 'only') return errors.push(`${at}: "mode" must be "deny" or "only".`);
    rules.push({ ...base, kind: r.kind as MatchRule['kind'], from, mode, to });
  });
  return { rules, errors };
}

/** Reads a rules file (or a bare list of rules). */
export function parseRulesText(text: string): { rules: ArchRule[]; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { rules: [], errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  return parseRules(data);
}

// ── Templates ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RuleTemplate {
  title: string;
  description: string;
  make: () => ArchRule;
}

const base = (name: string, description: string): Omit<RuleBase, 'severity'> & { severity: Severity } => ({ id: newRuleId(), name, enabled: true, severity: 'error', scopes: ['main'], description });

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    title: 'Features don’t depend on other features',
    description: 'Feature modules stay independent; shared code moves to a core module.',
    make: () => ({ ...base('Features don’t depend on other features', 'Feature modules stay independent; shared code moves to a core module.'), kind: 'module-deps', from: [':feature:**'], mode: 'deny', to: [':feature:**'] }),
  },
  {
    title: 'Core doesn’t depend on features or the app',
    description: 'Lower-level modules never reach up into features or the app module.',
    make: () => ({ ...base('Core doesn’t depend on features or the app', 'Lower-level modules never reach up into features or the app module.'), kind: 'module-deps', from: [':core:**'], mode: 'deny', to: [':feature:**', ':app', ':app-*'] }),
  },
  {
    title: 'Layers: app → feature → core',
    description: 'Each layer may only depend on the layers below it.',
    make: () => ({
      ...base('Layers: app → feature → core', 'Each layer may only depend on the layers below it.'),
      kind: 'layers',
      layers: [
        { name: 'app', modules: [':app', ':app-*'] },
        { name: 'feature', modules: [':feature:**'] },
        { name: 'core', modules: [':core:**'] },
      ],
      sameLayer: 'allow',
    }),
  },
  {
    title: 'Domain code doesn’t use Android',
    description: 'Domain logic stays plain Kotlin/Java, testable without a device.',
    make: () => ({ ...base('Domain code doesn’t use Android', 'Domain logic stays plain Kotlin/Java, testable without a device.'), kind: 'imports', from: ['**.domain.**'], mode: 'deny', to: ['android.**', 'androidx.**'] }),
  },
  {
    title: 'Domain code doesn’t use the data layer',
    description: 'Domain depends on interfaces; data implements them.',
    make: () => ({ ...base('Domain code doesn’t use the data layer', 'Domain depends on interfaces; data implements them.'), kind: 'imports', from: ['**.domain.**'], mode: 'deny', to: ['**.data.**'] }),
  },
  {
    title: 'UI doesn’t talk to databases or the network',
    description: 'Screens go through repositories or use cases.',
    make: () => ({ ...base('UI doesn’t talk to databases or the network', 'Screens go through repositories or use cases.'), kind: 'imports', from: ['**.ui.**', '**.feature.**'], mode: 'deny', to: ['**.database.**', '**.network.**', 'androidx.room.**', 'retrofit2.**', 'okhttp3.**'] }),
  },
  {
    title: 'Features don’t use Retrofit or Room directly',
    description: 'Network and database libraries stay in data modules.',
    make: () => ({ ...base('Features don’t use Retrofit or Room directly', 'Network and database libraries stay in data modules.'), kind: 'module-libraries', from: [':feature:**'], mode: 'deny', to: ['com.squareup.retrofit2:*', 'androidx.room:*'] }),
  },
];
