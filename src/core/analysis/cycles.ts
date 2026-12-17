import { packageNodeId } from '@/core/graph/codeGraph';
import { buildLogicIds } from '@/core/graph/moduleGraph';
import type { DependencyEdge, ProjectModel } from '@/core/model';
import { shortestCycle, stronglyConnected } from './graphAlgo';

export type CycleLevel = 'module' | 'package' | 'class';

/** One arrow inside a cycle. */
export interface CycleEdge {
  /** Node ids as the graph views use them: module id, `p:<module>|<package>`, `c:<class index>`. */
  from: string;
  to: string;
  /** Written references (code) or declarations (modules) behind it. */
  count: number;
  /** Where the first one is. */
  file?: string;
  line?: number;
  text?: string;
  /** The module dependency is conditional, or every class reference matched more than one class. */
  inferred?: boolean;
}

/** A strongly connected set: every member reaches every other through dependencies. */
export interface Cycle {
  level: CycleLevel;
  /** Node ids, in a stable order (example path first). */
  nodes: string[];
  /** Every arrow between two members. */
  edges: CycleEdge[];
  /** A shortest loop through the first member, e.g. [a, b, a]. */
  example: string[];
  /** The arrows with the fewest references: the cheapest places to break the cycle. */
  weakest: CycleEdge[];
}

export interface CycleReport {
  modules: Cycle[];
  packages: Cycle[];
  classes: Cycle[];
}

/** Builds cycles from a set of keyed arrows. */
function findCycles(level: CycleLevel, ids: string[], arrows: Map<string, CycleEdge>): Cycle[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const adj: number[][] = ids.map(() => []);
  for (const a of arrows.values()) adj[at.get(a.from)!]!.push(at.get(a.to)!);
  const out: Cycle[] = [];
  const comps = stronglyConnected(adj);
  // Arrows inside each component, in one pass (big projects can have many class cycles).
  const compOf = new Int32Array(ids.length).fill(-1);
  comps.forEach((c, ci) => c.forEach((v) => (compOf[v] = ci)));
  const inside: CycleEdge[][] = comps.map(() => []);
  for (const a of arrows.values()) {
    const ca = compOf[at.get(a.from)!]!;
    if (ca !== -1 && ca === compOf[at.get(a.to)!]) inside[ca]!.push(a);
  }
  for (const [ci, comp] of comps.entries()) {
    const members = new Set(comp);
    // Start the example at the member with the smallest id, so results don't depend on traversal order.
    const start = comp.reduce((a, b) => (ids[a]! < ids[b]! ? a : b));
    const loop = shortestCycle(adj, members, start).map((i) => ids[i]!);
    const inLoop = new Set(loop);
    const rest = comp.map((i) => ids[i]!).filter((id) => !inLoop.has(id)).sort();
    const nodeIds = [...loop.slice(0, -1), ...rest];
    const edges = inside[ci]!;
    const min = Math.min(...edges.map((e) => e.count));
    out.push({ level, nodes: nodeIds, edges, example: loop, weakest: edges.filter((e) => e.count === min).slice(0, 5) });
  }
  // Largest first, then by first member.
  return out.sort((a, b) => b.nodes.length - a.nodes.length || (a.nodes[0]! < b.nodes[0]! ? -1 : 1));
}

/**
 * Cycles in production code: module dependencies of the `main` scope (test dependencies that point back into the
 * code they test are normal and Gradle allows them), and Java/Kotlin references from production source sets.
 */
export function findAllCycles(model: ProjectModel): CycleReport {
  return { modules: moduleCycles(model), packages: codeCycles(model, 'package'), classes: codeCycles(model, 'class') };
}

/** Whether a module dependency counts for cycles: production scope, between two project modules, not build logic. */
export function cycleEdge(e: DependencyEdge, logic: Set<string>): boolean {
  return e.target === 'module' && e.config.scope === 'main' && e.from !== e.to && !logic.has(e.from) && !logic.has(e.to);
}

export function moduleCycles(model: ProjectModel): Cycle[] {
  const logic = buildLogicIds(model);
  const arrows = new Map<string, CycleEdge>();
  for (const e of model.edges) {
    if (!cycleEdge(e, logic)) continue;
    const key = `${e.from}\u0000${e.to}`;
    const a = arrows.get(key);
    if (a) {
      a.count++;
      if (e.confidence === 'exact') delete a.inferred;
    } else {
      arrows.set(key, { from: e.from, to: e.to, count: 1, file: e.evidence.file, line: e.evidence.line, text: e.evidence.text, ...(e.confidence === 'inferred' ? { inferred: true } : {}) });
    }
  }
  return findCycles('module', model.modules.map((m) => m.id), arrows);
}

function codeCycles(model: ProjectModel, level: 'package' | 'class'): Cycle[] {
  const code = model.code;
  if (!code) return [];
  const logic = buildLogicIds(model);
  const keyOf = (ci: number): string | undefined => {
    const c = code.classes[ci]!;
    if (c.file < 0 || logic.has(c.module)) return undefined;
    if (code.files[c.file]!.scope !== 'main') return undefined;
    return level === 'package' ? packageNodeId(c.module, c.package) : `c:${ci}`;
  };
  const ids = new Set<string>();
  const arrows = new Map<string, CycleEdge>();
  for (const e of code.edges) {
    const a = keyOf(e.from);
    const b = keyOf(e.to);
    if (!a || !b) continue;
    ids.add(a);
    ids.add(b);
    if (a === b) continue;
    const key = `${a}\u0000${b}`;
    const arrow = arrows.get(key);
    if (arrow) {
      arrow.count += e.count;
      if (!e.inferred) delete arrow.inferred;
    } else {
      const from = code.classes[e.from]!;
      arrows.set(key, { from: a, to: b, count: e.count, file: code.files[from.file]!.path, line: e.line, text: e.text, ...(e.inferred ? { inferred: true } : {}) });
    }
  }
  return findCycles(level, [...ids].sort(), arrows);
}
