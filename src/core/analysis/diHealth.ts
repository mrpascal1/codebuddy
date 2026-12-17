import type { CodeFile } from '@/core/code/model';
import type { DiBinding, DiContainer, DiModel } from '@/core/di/model';
import { HILT_SCOPE_COMPONENT } from '@/core/di/resolve';
import { bindingLabel, bindingNodeId, containerNodeId } from '@/core/graph/diGraph';
import { variantChoices } from '@/core/graph/moduleGraph';
import type { Diagnostic, DiagnosticLink, Evidence, ProjectModel, Severity } from '@/core/model';
import { shortestCycle, stronglyConnected } from './graphAlgo';

/**
 * DI health checks. Severity follows what the framework does with the problem: Dagger and Hilt reject missing and
 * duplicate bindings, scope mismatches and dependency cycles at compile time (errors); Koin only finds out at run
 * time and untyped definitions can hide a provider from us (warnings). Unused providers are notes.
 *
 * Only production code is judged: bindings from test source sets and @TestInstallIn modules are left out, and a
 * production need that only test code provides counts as missing.
 */
export function diHealth(model: ProjectModel): Diagnostic[] {
  const di = model.di;
  const code = model.code;
  if (!di || !code || !di.bindings.length) return [];
  const cx = new Checker(model, di, code.files);
  return [...cx.missing(), ...cx.duplicates(), ...cx.scopes(), ...cx.cycles(), ...cx.unused()];
}

/** Kinds Dagger treats as implicit (an explicit binding for the same type wins) or as contributions. */
const IMPLICIT = new Set<DiBinding['kind']>(['inject', 'hilt-viewmodel', 'hilt-worker', 'assisted-inject', 'assisted-factory']);
/** Kinds the framework itself asks for (view models, workers, fragments), so nobody in the project needs to. */
const FRAMEWORK_USED = new Set<DiBinding['kind']>(['hilt-viewmodel', 'hilt-worker', 'koin-viewmodel', 'koin-worker', 'koin-fragment', 'assisted-inject', 'assisted-factory']);

const COMPONENT_KINDS = new Set<DiContainer['kind']>(['hilt-component', 'component', 'subcomponent']);

class Checker {
  private container: Map<string, DiContainer>;
  private prod: boolean[];
  private comps = new Map<string, string[]>();
  private ancestors = new Map<string, Set<string>>();
  private choices;
  /** A Dagger or Hilt compiler runs somewhere in the build, so Dagger problems break it. */
  private daggerBuilds: boolean;

  constructor(
    private model: ProjectModel,
    private di: DiModel,
    private files: CodeFile[],
  ) {
    this.container = new Map(di.containers.map((c) => [c.id, c]));
    this.prod = di.bindings.map((b) => this.isProd(b));
    this.choices = variantChoices(model);
    this.daggerBuilds =
      model.edges.some((e) => e.target === 'library' && e.config.category === 'processor' && e.to.startsWith('com.google.dagger:')) ||
      model.modules.some((m) => m.plugins.some((p) => p.id === 'com.google.dagger.hilt.android' || p.id === 'dagger.hilt.android.plugin'));
  }

  /** Error when the Dagger compiler would reject it; a warning when no Dagger compiler is set up. */
  private daggerSeverity(): Severity {
    return this.daggerBuilds ? 'error' : 'warning';
  }

  private static NO_COMPILER = ' No Dagger or Hilt compiler is set up in this build, so nothing checks this when building.';

  private isProd(b: DiBinding): boolean {
    if (this.files[b.file]?.scope !== 'main') return false;
    const c = b.container ? this.container.get(b.container) : undefined;
    return !c?.test;
  }

  private dagger = (b: DiBinding) => b.frameworks.includes('dagger') && !b.frameworks.includes('koin');
  private koin = (b: DiBinding) => b.frameworks.includes('koin');

  private ev(b: DiBinding, line = b.line, text = b.text): Evidence {
    return { file: this.files[b.file]!.path, line, text };
  }

  private link(i: number): DiagnosticLink {
    // Two providers of one type would both read "Clock"; name the member that provides it.
    return { view: 'di', id: bindingNodeId(i), label: this.where(this.di.bindings[i]!) };
  }

  private where(b: DiBinding): string {
    return b.member ? `${this.className(b)}.${b.member}` : bindingLabel(b);
  }

  private className(b: DiBinding): string {
    if (b.class !== undefined) return this.model.code!.classes[b.class]?.name ?? '';
    const c = b.container ? this.container.get(b.container) : undefined;
    return c?.name ?? '';
  }

  private modulesOf(ids: number[]): string[] {
    return [...new Set(ids.map((i) => this.files[this.di.bindings[i]!.file]!.module))];
  }

  /** Components a container's bindings end up in: itself for components, the components a module is installed in. */
  private componentsOf(id: string | undefined, seen = new Set<string>()): string[] {
    if (!id) return [];
    const cached = this.comps.get(id);
    if (cached) return cached;
    const c = this.container.get(id);
    if (!c || seen.has(id)) return [];
    seen.add(id);
    let out: string[] = [];
    if (COMPONENT_KINDS.has(c.kind)) out = [id];
    else if (c.kind === 'dagger-module') {
      const set = new Set<string>();
      for (const l of c.links) if (l.kind === 'installed-in') set.add(l.to);
      // Modules that include this one bring it into their components.
      for (const other of this.di.containers) {
        if (other.links.some((l) => l.kind === 'includes' && l.to === id)) for (const x of this.componentsOf(other.id, seen)) set.add(x);
      }
      out = [...set];
    }
    this.comps.set(id, out);
    return out;
  }

  /** A component and every component above it (its bindings are visible inside it). */
  private above(id: string): Set<string> {
    let set = this.ancestors.get(id);
    if (set) return set;
    set = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const c = this.container.get(stack.pop()!);
      if (!c) continue;
      const ups = [c.parent, ...c.links.filter((l) => l.kind === 'child-of').map((l) => l.to)];
      for (const u of ups) if (u && !set.has(u)) (set.add(u), stack.push(u));
    }
    this.ancestors.set(id, set);
    return set;
  }

  /** Two files can be in the same build unless they belong to different flavors or build types. */
  private sameBuild(a: DiBinding, b: DiBinding): boolean {
    const va = this.files[a.file]?.variant ?? [];
    const vb = this.files[b.file]?.variant ?? [];
    if (!va.length || !vb.length) return true;
    const bt = (v: string[]) => v.filter((t) => this.choices.buildTypes.includes(t));
    const fl = (v: string[]) => v.filter((t) => !this.choices.buildTypes.includes(t));
    const [ba, bb, fa, fb] = [bt(va), bt(vb), fl(va), fl(vb)];
    if (ba.length && bb.length && !ba.some((t) => bb.includes(t))) return false;
    if (fa.length && fb.length && !fa.some((t) => fb.includes(t))) return false;
    return true;
  }

  /** Targets of a need that a binding can actually use: production ones for production code. */
  private targets(bi: number, targets: number[]): number[] {
    const b = this.di.bindings[bi]!;
    return targets.filter((t) => (!this.prod[bi] || this.prod[t]) && this.sameBuild(b, this.di.bindings[t]!));
  }

  /** One finding per missing type, listing where it is asked for. */
  *missing(): Generator<Diagnostic> {
    const byKey = new Map<string, { asks: { b: number; n: number }[]; onlyTest: boolean }>();
    this.di.bindings.forEach((b, bi) => {
      if (!this.prod[bi]) return;
      b.needs.forEach((n, ni) => {
        if (n.builtin) return;
        if (this.targets(bi, n.targets).length) return;
        const e = byKey.get(n.key) ?? byKey.set(n.key, { asks: [], onlyTest: true }).get(n.key)!;
        e.asks.push({ b: bi, n: ni });
        if (!n.targets.length) e.onlyTest = false;
      });
    });
    for (const [key, { asks, onlyTest }] of byKey) {
      const first = this.di.bindings[asks[0]!.b]!;
      const need = first.needs[asks[0]!.n]!;
      const daggerAsk = asks.some((a) => this.dagger(this.di.bindings[a.b]!) && !this.di.bindings[a.b]!.inferredFramework);
      const hard = daggerAsk && this.daggerBuilds;
      const askers = [...new Set(asks.map((a) => this.where(this.di.bindings[a.b]!)))];
      const who = `${askers.slice(0, 3).join(', ')}${askers.length > 3 ? ` and ${askers.length - 3} more` : ''}`;
      const type = need.qualifier ? `${need.type} @${need.qualifier}` : need.type;
      const koinOnly = asks.every((a) => this.koin(this.di.bindings[a.b]!));
      const why = onlyTest
        ? ' Only test code provides it.'
        : koinOnly
          ? ' If a definition creates it without saying its type (e.g. `single { create() }`), give the definition a type so it can be matched.'
          : hard
            ? ' Dagger will fail to compile unless a library or generated code provides it.'
            : daggerAsk
              ? Checker.NO_COMPILER
              : '';
      yield {
        severity: hard ? 'error' : 'warning',
        code: 'di-missing-binding',
        message: `No provider found for ${type}, asked for by ${who}${asks.length > 1 ? ` (${asks.length} places)` : ''}.${why}`,
        modules: this.modulesOf(asks.map((a) => a.b)),
        evidence: this.ev(first, need.line, need.text),
        links: [{ view: 'di', id: `m:${key}`, label: type }, ...[...new Set(asks.map((a) => a.b))].slice(0, 4).map((b) => this.link(b))],
      };
    }
  }

  /** The same key bound twice where one component can see both (Dagger only; Koin lets definitions override). */
  *duplicates(): Generator<Diagnostic> {
    const byKey = new Map<string, number[]>();
    this.di.bindings.forEach((b, bi) => {
      if (!this.prod[bi] || b.role !== 'provider' || !this.dagger(b) || IMPLICIT.has(b.kind)) return;
      if (b.multibinding || b.kind === 'multibinds' || b.kind === 'optional') return;
      (byKey.get(b.key) ?? byKey.set(b.key, []).get(b.key)!).push(bi);
    });
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      const clash = new Set<number>();
      const where = new Set<string>();
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = this.di.bindings[list[i]!]!;
          const b = this.di.bindings[list[j]!]!;
          if (!this.sameBuild(a, b)) continue;
          const ca = this.componentsOf(a.container);
          const cb = this.componentsOf(b.container);
          for (const x of ca) {
            for (const y of cb) {
              const lower = this.above(x).has(y) ? x : this.above(y).has(x) ? y : undefined;
              if (!lower) continue;
              clash.add(list[i]!).add(list[j]!);
              where.add(this.container.get(lower)?.name ?? lower);
            }
          }
        }
      }
      if (clash.size < 2) continue;
      const ids = [...clash];
      const first = this.di.bindings[ids[0]!]!;
      const comps = [...where];
      yield {
        severity: this.daggerSeverity(),
        code: 'di-duplicate-binding',
        message: `${bindingLabel(first)} is bound ${ids.length} times in ${comps.join(', ')}: ${ids.map((i) => this.where(this.di.bindings[i]!)).join(', ')}. Dagger rejects duplicate bindings; keep one, or give them different qualifiers.${this.daggerBuilds ? '' : Checker.NO_COMPILER}`,
        modules: this.modulesOf(ids),
        evidence: this.ev(first),
        links: ids.slice(0, 5).map((i) => this.link(i)),
      };
    }
  }

  /** Scope annotations the component doesn't have, and needs only a narrower component provides. */
  *scopes(): Generator<Diagnostic> {
    // (a) A scoped @Provides / @Binds installed in a component with another scope.
    for (let bi = 0; bi < this.di.bindings.length; bi++) {
      const b = this.di.bindings[bi]!;
      if (!this.prod[bi] || !this.dagger(b) || !b.scope || b.scope === 'Reusable' || (b.kind !== 'provides' && b.kind !== 'binds')) continue;
      const wrong = this.componentsOf(b.container).filter((cid) => !this.scopesOf(cid).has(b.scope!));
      if (!wrong.length) continue;
      const names = wrong.map((c) => this.container.get(c)?.name ?? c);
      const hilt = HILT_SCOPE_COMPONENT[b.scope];
      yield {
        severity: this.daggerSeverity(),
        code: 'di-scope-mismatch',
        message: `${this.where(b)} is @${b.scope} but its module is installed in ${names.join(', ')}${hilt ? `; @${b.scope} bindings belong in ${hilt}` : ', which does not have that scope'}.${this.daggerBuilds ? '' : Checker.NO_COMPILER}`,
        modules: this.modulesOf([bi]),
        evidence: this.ev(b),
        links: [this.link(bi), ...wrong.slice(0, 3).map((c) => ({ view: 'di' as const, id: containerNodeId(c), label: this.container.get(c)?.name ?? c }))],
      };
    }
    // (b) Needs whose providers all live in components the asker's component can't see.
    for (let bi = 0; bi < this.di.bindings.length; bi++) {
      const b = this.di.bindings[bi]!;
      if (!this.prod[bi] || !this.dagger(b)) continue;
      const mine = this.componentsOf(b.container);
      if (!mine.length) continue;
      for (const n of b.needs) {
        const ts = this.targets(bi, n.targets).filter((t) => this.dagger(this.di.bindings[t]!));
        if (!ts.length) continue;
        for (const cid of mine) {
          const visible = this.above(cid);
          const reachable = ts.some((t) => {
            const tc = this.componentsOf(this.di.bindings[t]!.container);
            return !tc.length || tc.some((x) => visible.has(x));
          });
          if (reachable) continue;
          const provided = [...new Set(ts.flatMap((t) => this.componentsOf(this.di.bindings[t]!.container)))].map((c) => this.container.get(c)?.name ?? c);
          const comp = this.container.get(cid)?.name ?? cid;
          yield {
            severity: this.daggerSeverity(),
            code: 'di-scope-mismatch',
            message: `${this.where(b)} (in ${comp}) needs ${n.qualifier ? `${n.type} @${n.qualifier}` : n.type}, which is only provided in ${provided.join(', ')}. ${comp} can only use bindings from itself and the components above it.${this.daggerBuilds ? '' : Checker.NO_COMPILER}`,
            modules: this.modulesOf([bi, ...ts]),
            evidence: this.ev(b, n.line, n.text),
            links: [this.link(bi), ...ts.slice(0, 3).map((t) => this.link(t))],
          };
          break;
        }
      }
    }
  }

  private scopesOf(cid: string): Set<string> {
    const c = this.container.get(cid);
    const s = new Set(c?.scopes ?? []);
    if (c?.kind === 'hilt-component') for (const [scope, comp] of Object.entries(HILT_SCOPE_COMPONENT)) if (comp === c.name) s.add(scope);
    return s;
  }

  /** Bindings that need each other without a Provider / Lazy in between. */
  *cycles(): Generator<Diagnostic> {
    const n = this.di.bindings.length;
    const adj: number[][] = Array.from({ length: n }, () => []);
    this.di.bindings.forEach((b, bi) => {
      if (!this.prod[bi] || b.role !== 'provider') return;
      for (const nd of b.needs) {
        if (nd.wrapper) continue;
        for (const t of this.targets(bi, nd.targets)) if (this.di.bindings[t]!.role === 'provider') adj[bi]!.push(t);
      }
    });
    for (const comp of stronglyConnected(adj)) {
      const members = new Set(comp);
      const start = Math.min(...comp);
      const loop = shortestCycle(adj, members, start);
      const bs = comp.map((i) => this.di.bindings[i]!);
      const hard = bs.some((b) => this.dagger(b)) && this.daggerBuilds;
      const path = loop.map((i) => bindingLabel(this.di.bindings[i]!)).join(' → ');
      const first = this.di.bindings[start]!;
      yield {
        severity: hard ? 'error' : 'warning',
        code: 'di-cycle',
        message: `Dependency cycle between ${comp.length} binding${comp.length === 1 ? '' : 's'}: ${path}. ${hard ? 'Dagger rejects this; ask for one of them as Provider<T> or Lazy<T> to break it.' : 'Koin will loop when it creates them; make one of them lazy to break it.'}`,
        modules: this.modulesOf(comp),
        evidence: this.ev(first),
        links: loop.slice(0, -1).slice(0, 5).map((i) => this.link(i)),
      };
    }
  }

  /** Providers no binding or injection site asks for. */
  *unused(): Generator<Diagnostic> {
    const used = new Set<number>();
    this.di.bindings.forEach((b) => b.needs.forEach((nd) => nd.targets.forEach((t) => used.add(t))));
    // Keys asked for at all (e.g. a Set<T> asked for while each contribution is bound to Set<T>).
    const asked = new Set(this.di.bindings.flatMap((b) => b.needs.map((nd) => nd.key)));
    for (let bi = 0; bi < this.di.bindings.length; bi++) {
      const b = this.di.bindings[bi]!;
      if (!this.prod[bi] || b.role !== 'provider' || used.has(bi) || FRAMEWORK_USED.has(b.kind)) continue;
      if (b.kind === 'inject' || b.kind === 'multibinds' || b.multibinding || asked.has(b.key)) continue;
      // Koin definitions whose type isn't written can't be matched, so we can't tell whether they are used.
      if (!b.key || b.key.startsWith('?')) continue;
      yield {
        severity: 'info',
        code: 'di-unused-provider',
        message: `Nothing in the project asks for ${bindingLabel(b)}${b.member ? ` (${this.where(b)})` : ''}. It may still be used by a library, generated code or a component's caller, or it can go.`,
        modules: this.modulesOf([bi]),
        evidence: this.ev(b),
        links: [this.link(bi)],
      };
    }
  }
}
