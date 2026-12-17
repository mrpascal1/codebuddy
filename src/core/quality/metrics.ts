import { DEFAULT_FILTER, type GraphFilter } from '@/core/graph/moduleGraph';
import { visibleClasses } from '@/core/graph/codeGraph';
import type { CodeClass, QualityUnit } from '@/core/code/model';
import type { Diagnostic, ProjectModel } from '@/core/model';
import { ATTRIBUTE_METRICS, ATTRIBUTE_ORDER, levelOf, METRIC_ORDER, type Attribute, type Level, type LevelMetric, type Thresholds } from './levels';

/**
 * Class metrics for the classes the filter shows. Size and complexity come from the parse (QualityUnit); coupling
 * and inheritance are counted here from the class graph, between visible classes only, so switching to test code
 * doesn't make production classes look more used.
 */
export interface ClassRow {
  unit: number;
  u: QualityUnit;
  cls: CodeClass;
  /** Levelled metrics; undefined where not meaningful (LCOM4 of an interface, Ca of a nested class). */
  m: Record<LevelMetric, number | undefined>;
  /** Distinct project classes it uses. */
  ce: number;
  /** Distinct outside (library, JDK, Android) classes it uses. */
  cboLib: number;
  /** The superclass chain ends in a class outside the project, so DIT is a lower bound. */
  ditExt: boolean;
}

export interface QualityReport {
  rows: ClassRow[];
  /** Unit index → row (visible units only). */
  byUnit: Map<number, ClassRow>;
}

export function hasQuality(model: ProjectModel): boolean {
  return !!model.code?.quality?.length;
}

export function classQuality(model: ProjectModel, filter: GraphFilter): QualityReport {
  const code = model.code;
  const units = code?.quality;
  const rows: ClassRow[] = [];
  const byUnit = new Map<number, ClassRow>();
  if (!code || !units) return { rows, byUnit };
  const visible = visibleClasses(model, filter);

  // Coupling between top-level classes, without inheritance-only links.
  const uses = new Map<number, Set<number>>();
  const usedBy = new Map<number, Set<number>>();
  const add = (m: Map<number, Set<number>>, k: number, v: number) => {
    let s = m.get(k);
    if (!s) m.set(k, (s = new Set()));
    s.add(v);
  };
  for (const e of code.edges) {
    if (!visible.has(e.from) || !visible.has(e.to) || e.from === e.to) continue;
    if (!e.kinds.some((k) => k === 'uses' || k === 'annotation')) continue;
    add(uses, e.from, e.to);
    add(usedBy, e.to, e.from);
  }

  const children = new Map<number, number>();
  units.forEach((u) => {
    if (!visible.has(u.cls)) return;
    for (const p of [u.superClass, ...(u.interfaces ?? [])]) if (p !== undefined) children.set(p, (children.get(p) ?? 0) + 1);
  });

  const depth = (i: number): { dit: number; ext: boolean } => {
    let d = 0;
    let cur = units[i]!;
    const seen = new Set([i]);
    while (cur.superClass !== undefined && !seen.has(cur.superClass)) {
      seen.add(cur.superClass);
      cur = units[cur.superClass]!;
      d++;
    }
    return cur.extExtends ? { dit: d + 1, ext: true } : { dit: d, ext: false };
  };

  units.forEach((u, i) => {
    if (!visible.has(u.cls)) return;
    const cls = code.classes[u.cls]!;
    const top = u.parent < 0;
    let ce: number;
    let ca: number | undefined;
    let cbo: number;
    let cboLib: number;
    if (top) {
      const out = uses.get(u.cls);
      const inn = usedBy.get(u.cls);
      ce = out?.size ?? 0;
      ca = inn?.size ?? 0;
      const all = new Set([...(out ?? []), ...(inn ?? [])]);
      cbo = all.size;
      cboLib = cls.external.reduce((n, x) => n + x.names.length, 0);
    } else {
      ce = (u.uses ?? []).filter((c) => visible.has(c) && c !== u.cls).length;
      ca = undefined;
      cbo = ce;
      cboLib = u.libUses ?? 0;
    }
    const { dit, ext } = depth(i);
    const row: ClassRow = {
      unit: i,
      u,
      cls,
      m: { loc: u.loc, nom: u.nom, nof: u.nof, wmc: u.wmc, maxCc: u.maxCc, rfc: u.rfc, dit, cbo, ca, noc: children.get(i) ?? 0, lcom4: u.lcom4 },
      ce,
      cboLib,
      ditExt: ext,
    };
    rows.push(row);
    byUnit.set(i, row);
  });
  return { rows, byUnit };
}

export interface RowLevels {
  metric: Partial<Record<LevelMetric, Level>>;
  attr: Partial<Record<Attribute, Level>>;
  /** Highest of coupling, complexity and lack of cohesion (CodeMR's C3). */
  overall?: Level;
  /** High or very high in coupling, complexity or lack of cohesion. */
  problematic: boolean;
  /** High or very high in all three. */
  highly: boolean;
}

export function rowLevels(row: ClassRow, t: Thresholds): RowLevels {
  const metric: Partial<Record<LevelMetric, Level>> = {};
  for (const k of METRIC_ORDER) {
    const l = levelOf(row.m[k], t[k]);
    if (l !== undefined) metric[k] = l;
  }
  const attr: Partial<Record<Attribute, Level>> = {};
  for (const a of ATTRIBUTE_ORDER) {
    let best: Level | undefined;
    for (const k of ATTRIBUTE_METRICS[a]) {
      const l = metric[k];
      if (l !== undefined && (best === undefined || l > best)) best = l;
    }
    if (best !== undefined) attr[a] = best;
  }
  const three = [attr.coupling, attr.complexity, attr.cohesion];
  const known = three.filter((l): l is Level => l !== undefined);
  const overall = known.length ? (Math.max(...known) as Level) : undefined;
  return {
    metric,
    attr,
    ...(overall !== undefined ? { overall } : {}),
    problematic: known.some((l) => l >= 3),
    highly: three.every((l) => l !== undefined && l >= 3),
  };
}

/** Highly problematic production classes, as Problems warnings. */
export function qualityProblems(model: ProjectModel, t: Thresholds): Diagnostic[] {
  if (!hasQuality(model)) return [];
  const code = model.code!;
  const out: Diagnostic[] = [];
  for (const row of classQuality(model, DEFAULT_FILTER).rows) {
    const lv = rowLevels(row, t);
    if (!lv.highly) continue;
    const file = code.files[row.cls.file];
    out.push({
      severity: 'warning',
      code: 'highly-problematic-class',
      message: `${row.u.name} is high in coupling (CBO ${row.m.cbo}), complexity (WMC ${row.m.wmc}, max method ${row.m.maxCc}) and lack of cohesion (LCOM4 ${row.m.lcom4}). Classes like this are the hardest to change and test; consider splitting it along its method groups.`,
      modules: [row.cls.module],
      ...(file ? { evidence: { file: file.path, line: row.u.line, text: '' } } : {}),
      links: [{ view: 'quality', id: String(row.unit), label: row.u.name }],
    });
  }
  return out;
}

/** LOC-weighted level of a set of rows (containers in the maps), or undefined when none has one. */
export function weightedLevel(items: { loc: number; level: Level | undefined }[]): Level | undefined {
  let w = 0;
  let sum = 0;
  for (const it of items) {
    if (it.level === undefined) continue;
    const weight = Math.max(1, it.loc);
    w += weight;
    sum += weight * it.level;
  }
  return w ? (Math.round(sum / w) as Level) : undefined;
}
