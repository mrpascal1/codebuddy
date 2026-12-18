import { codeIndex, shortPackage } from '@/core/graph/codeGraph';
import type { Diagnostic, ProjectModel } from '@/core/model';
import { findAllCycles, type Cycle, type CycleReport } from './cycles';
import { diHealth } from './diHealth';
import { computeMetrics, type MetricsReport } from './metrics';
import { evaluateRules, type ArchRule, type RuleResult } from './rules';

/**
 * Everything worked out from a model after the scan. Nothing here is stored in the model or the snapshot: it is
 * recomputed when a model is opened, so older snapshots get the newer checks too.
 */
export interface Insights {
  cycles: CycleReport;
  metrics: MetricsReport;
  di: Diagnostic[];
  /** Module and package cycles as Problems entries (class cycles stay in Insights). */
  cycleProblems: Diagnostic[];
}

const cache = new WeakMap<ProjectModel, Insights>();

/** Records insights worked out elsewhere (in the analysis worker) for this model, so insightsOf doesn't redo them. */
export function setInsights(model: ProjectModel, insights: Insights): void {
  cache.set(model, insights);
}

export function insightsOf(model: ProjectModel): Insights {
  let i = cache.get(model);
  if (i) return i;
  const cycles = findAllCycles(model);
  i = { cycles, metrics: computeMetrics(model), di: diHealth(model), cycleProblems: cycleProblems(model, cycles) };
  cache.set(model, i);
  return i;
}

export type ProblemCategory = 'build' | 'code' | 'cycles' | 'di' | 'rules' | 'quality';

export const CATEGORY_LABEL: Record<ProblemCategory, string> = {
  build: 'Build files',
  code: 'Code vs build',
  cycles: 'Cycles',
  di: 'Dependency injection',
  rules: 'Rules',
  quality: 'Class quality',
};

export const CATEGORY_ORDER: ProblemCategory[] = ['build', 'code', 'cycles', 'di', 'rules', 'quality'];

export function problemCategory(d: Diagnostic): ProblemCategory {
  if (d.code === 'module-cycle' || d.code === 'package-cycle') return 'cycles';
  if (d.code.startsWith('di-')) return 'di';
  if (d.code === 'rule-violation') return 'rules';
  if (d.code === 'highly-problematic-class') return 'quality';
  if (d.code === 'undeclared-module-use' || d.code === 'possibly-unused-dependency') return 'code';
  return 'build';
}

/** Problems from the scan, then cycles, DI checks, rule breaks and class-quality warnings. */
export function allProblems(model: ProjectModel, rules: RuleResult[], quality: Diagnostic[] = []): Diagnostic[] {
  const ins = insightsOf(model);
  return [...model.diagnostics, ...ins.cycleProblems, ...ins.di, ...rules.flatMap((r) => r.violations), ...quality];
}

export { evaluateRules };
export type { ArchRule, RuleResult };

/** Readable name of a cycle node. */
export function cycleNodeLabel(model: ProjectModel, cycle: Cycle, id: string): string {
  if (cycle.level === 'module') return model.modules.find((m) => m.id === id)?.path ?? id;
  const idx = codeIndex(model);
  if (cycle.level === 'package') {
    const pkg = id.slice(id.lastIndexOf('|') + 1);
    return idx ? shortPackage(idx, pkg) : pkg;
  }
  return idx?.code.classes[Number(id.slice(2))]?.name ?? id;
}

function cycleProblems(model: ProjectModel, cycles: CycleReport): Diagnostic[] {
  const out: Diagnostic[] = [];
  const label = (c: Cycle, id: string) => cycleNodeLabel(model, c, id);
  for (const c of cycles.modules) {
    const first = c.edges.find((e) => e.from === c.example[0] && e.to === c.example[1]) ?? c.edges[0]!;
    const inferred = c.edges.some((e) => e.inferred);
    out.push({
      severity: 'error',
      code: 'module-cycle',
      message: `Module cycle in production dependencies: ${c.example.map((id) => label(c, id)).join(' → ')}${c.nodes.length > c.example.length - 1 ? ` (${c.nodes.length} modules in all)` : ''}. Gradle can't build modules that depend on each other.${inferred ? ' Some of these dependencies are conditional, so the cycle may only exist in some builds.' : ''}`,
      modules: c.nodes,
      ...(first.file ? { evidence: { file: first.file, line: first.line ?? 1, text: first.text ?? '' } } : {}),
      links: c.nodes.slice(0, 6).map((id) => ({ view: 'module' as const, id, label: label(c, id) })),
    });
  }
  for (const c of cycles.packages) {
    const first = c.edges.find((e) => e.from === c.example[0] && e.to === c.example[1]) ?? c.edges[0]!;
    const weak = c.weakest[0];
    const mods = [...new Set(c.nodes.map((id) => id.slice(2, id.lastIndexOf('|'))))];
    out.push({
      severity: 'warning',
      code: 'package-cycle',
      message: `Package cycle: ${c.example.map((id) => label(c, id)).join(' → ')}${c.nodes.length > c.example.length - 1 ? ` (${c.nodes.length} packages in all)` : ''}.${weak ? ` Fewest references: ${label(c, weak.from)} → ${label(c, weak.to)} (${weak.count}).` : ''}`,
      modules: mods,
      ...(first.file ? { evidence: { file: first.file, line: first.line ?? 1, text: first.text ?? '' } } : {}),
      links: c.nodes.slice(0, 6).map((id) => ({ view: 'code' as const, id, label: label(c, id) })),
    });
  }
  return out;
}
