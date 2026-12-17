import { packageNodeId } from '@/core/graph/codeGraph';
import { buildLogicIds } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { cycleEdge } from './cycles';
import { longestPaths } from './graphAlgo';

/**
 * Size and coupling numbers. Like cycles, they count production code only: `main`-scope module dependencies and
 * classes from production source sets.
 */
export interface ModuleMetrics {
  id: string;
  /** Afferent coupling: project modules that depend on this one. */
  fanIn: number;
  /** Efferent coupling: project modules this one depends on. */
  fanOut: number;
  /** fanOut / (fanIn + fanOut): 0 = stable (only depended on), 1 = unstable (only depends). Undefined when both are 0. */
  instability?: number;
  /** Longest chain of module dependencies below this module (0 = depends on no project module). */
  depth: number;
  /** Modules that depend on this one directly or through others: what a change here can affect. */
  dependents: number;
  /** Library dependencies (production scope). */
  libraries: number;
  /** Production Java/Kotlin files, lines and classes. */
  files: number;
  lines: number;
  classes: number;
}

export interface PackageMetrics {
  /** `p:<module>|<package>`, as in the Code view. */
  id: string;
  module: string;
  package: string;
  fanIn: number;
  fanOut: number;
  instability?: number;
  classes: number;
  lines: number;
}

export interface MetricsReport {
  modules: ModuleMetrics[];
  packages: PackageMetrics[];
  /** The longest chain of module dependencies, top to bottom: the build's critical path. */
  longestChain: string[];
}

const instability = (fanIn: number, fanOut: number) => (fanIn + fanOut === 0 ? undefined : fanOut / (fanIn + fanOut));

export function computeMetrics(model: ProjectModel): MetricsReport {
  const logic = buildLogicIds(model);
  const mods = model.modules.filter((m) => !logic.has(m.id) && m.kind !== 'root');
  // Root projects stay when something depends on them (rare, but then they are real modules).
  const used = new Set(model.edges.filter((e) => cycleEdge(e, logic)).flatMap((e) => [e.from, e.to]));
  for (const m of model.modules) if (m.kind === 'root' && used.has(m.id) && !logic.has(m.id)) mods.push(m);
  const at = new Map(mods.map((m, i) => [m.id, i]));
  const outs: Set<number>[] = mods.map(() => new Set());
  const ins: Set<number>[] = mods.map(() => new Set());
  const libs: Set<string>[] = mods.map(() => new Set());
  for (const e of model.edges) {
    const a = at.get(e.from);
    if (a === undefined || e.config.scope !== 'main') continue;
    if (e.target === 'library') libs[a]!.add(e.to);
    if (!cycleEdge(e, logic)) continue;
    const b = at.get(e.to);
    if (b === undefined) continue;
    outs[a]!.add(b);
    ins[b]!.add(a);
  }
  const adj = outs.map((s) => [...s]);
  const { depth, next } = longestPaths(adj);

  // Transitive dependents: walk incoming edges from each module.
  const dependents = mods.map((_, i) => {
    const seen = new Set<number>([i]);
    const stack = [i];
    while (stack.length) for (const p of ins[stack.pop()!]!) if (!seen.has(p)) (seen.add(p), stack.push(p));
    return seen.size - 1;
  });

  const size = new Map<string, { files: number; lines: number; classes: number }>();
  const code = model.code;
  const sizeOf = (id: string) => size.get(id) ?? size.set(id, { files: 0, lines: 0, classes: 0 }).get(id)!;
  if (code) {
    for (const f of code.files) {
      if (f.scope !== 'main') continue;
      const s = sizeOf(f.module);
      s.files++;
      s.lines += f.loc;
    }
    for (const c of code.classes) if (c.file >= 0 && code.files[c.file]!.scope === 'main' && c.kind !== 'file') sizeOf(c.module).classes++;
  }

  const modules: ModuleMetrics[] = mods.map((m, i) => {
    const s = size.get(m.id);
    const fanIn = ins[i]!.size;
    const fanOut = outs[i]!.size;
    return {
      id: m.id,
      fanIn,
      fanOut,
      ...(instability(fanIn, fanOut) !== undefined ? { instability: instability(fanIn, fanOut) } : {}),
      depth: depth[i]!,
      dependents: dependents[i]!,
      libraries: libs[i]!.size,
      files: s?.files ?? 0,
      lines: s?.lines ?? 0,
      classes: s?.classes ?? 0,
    };
  });

  // Longest chain: start at the deepest module (ties: most dependents, then id) and follow it down.
  const longestChain: string[] = [];
  if (mods.length) {
    let start = 0;
    for (let i = 1; i < mods.length; i++) {
      const d = depth[i]! - depth[start]!;
      if (d > 0 || (d === 0 && (dependents[i]! < dependents[start]! || (dependents[i] === dependents[start] && mods[i]!.id < mods[start]!.id)))) start = i;
    }
    if (depth[start]! > 0) {
      const seen = new Set<number>();
      for (let v = start; v !== -1 && !seen.has(v); v = next[v]!) {
        seen.add(v);
        longestChain.push(mods[v]!.id);
      }
    }
  }

  return { modules, packages: packageMetrics(model, logic), longestChain };
}

function packageMetrics(model: ProjectModel, logic: Set<string>): PackageMetrics[] {
  const code = model.code;
  if (!code) return [];
  const pk = new Map<string, PackageMetrics & { ins: Set<string>; outs: Set<string>; files: Set<number> }>();
  const keyOf = (ci: number) => {
    const c = code.classes[ci]!;
    if (c.file < 0 || logic.has(c.module) || code.files[c.file]!.scope !== 'main') return undefined;
    const id = packageNodeId(c.module, c.package);
    let p = pk.get(id);
    if (!p) pk.set(id, (p = { id, module: c.module, package: c.package, fanIn: 0, fanOut: 0, classes: 0, lines: 0, ins: new Set(), outs: new Set(), files: new Set() }));
    return p;
  };
  code.classes.forEach((c, i) => {
    const p = keyOf(i);
    if (!p) return;
    if (c.kind !== 'file') p.classes++;
    if (!p.files.has(c.file)) {
      p.files.add(c.file);
      p.lines += code.files[c.file]!.loc;
    }
  });
  for (const e of code.edges) {
    const a = keyOf(e.from);
    const b = keyOf(e.to);
    if (!a || !b || a === b) continue;
    a.outs.add(b.id);
    b.ins.add(a.id);
  }
  return [...pk.values()].map(({ ins, outs, files: _files, ...p }) => {
    const i = instability(ins.size, outs.size);
    return { ...p, fanIn: ins.size, fanOut: outs.size, ...(i !== undefined ? { instability: i } : {}) };
  });
}
