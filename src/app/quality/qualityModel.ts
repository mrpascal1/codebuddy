import { codeIndex, shortPackage } from '@/core/graph/codeGraph';
import type { ProjectModel } from '@/core/model';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, METRIC_INFO, METRIC_ORDER, type Attribute, type Level, type LevelMetric } from '@/core/quality/levels';
import { weightedLevel, type QualityReport, type RowLevels } from '@/core/quality/metrics';

/** What the maps and the class table are coloured by. */
export type QualityColorBy = 'overall' | Attribute | LevelMetric;

export const COLOR_BY_GROUPS: { label: string; items: { value: QualityColorBy; label: string }[] }[] = [
  {
    label: 'Quality',
    items: [{ value: 'overall', label: 'Overall (worst of coupling, complexity, cohesion)' }, ...ATTRIBUTE_ORDER.map((a) => ({ value: a as QualityColorBy, label: ATTRIBUTE_LABEL[a] }))],
  },
  { label: 'Metric', items: METRIC_ORDER.map((m) => ({ value: m as QualityColorBy, label: `${METRIC_INFO[m].label} (${METRIC_INFO[m].short})` })) },
];

export function colorByLabel(by: QualityColorBy): string {
  if (by === 'overall') return 'Overall';
  if ((ATTRIBUTE_ORDER as string[]).includes(by)) return ATTRIBUTE_LABEL[by as Attribute];
  return METRIC_INFO[by as LevelMetric].label;
}

export function levelFor(lv: RowLevels | undefined, by: QualityColorBy): Level | undefined {
  if (!lv) return undefined;
  if (by === 'overall') return lv.overall;
  if ((ATTRIBUTE_ORDER as string[]).includes(by)) return lv.attr[by as Attribute];
  return lv.metric[by as LevelMetric];
}

export type QualitySection = 'overview' | 'map' | 'classes';
export type MapKind = 'treemap' | 'sunburst' | 'circles';

export interface QualityState {
  section: QualitySection;
  map: MapKind;
  colorBy: QualityColorBy;
  /** Map node the map is zoomed into. */
  root: string;
  problematicOnly: boolean;
}

export const DEFAULT_QUALITY_STATE: QualityState = { section: 'overview', map: 'treemap', colorBy: 'overall', root: 'root', problematicOnly: false };

/**
 * A node of the maps: project → module → package → class → nested class. `own` is the lines that belong to the
 * node itself (for a class, minus its nested classes), so each class's area is its whole LOC.
 */
export interface MapNode {
  id: string;
  name: string;
  kind: 'root' | 'module' | 'package' | 'class';
  unit?: number;
  own: number;
  level?: Level;
  children: MapNode[];
  parent?: MapNode;
}

export function buildHierarchy(model: ProjectModel, report: QualityReport, levels: Map<number, RowLevels>, by: QualityColorBy, modulePath: (id: string) => string): MapNode {
  const idx = codeIndex(model);
  const root: MapNode = { id: 'root', name: model.name, kind: 'root', own: 0, children: [] };
  const modules = new Map<string, MapNode>();
  const packages = new Map<string, MapNode>();
  const units = new Map<number, MapNode>();
  // Rows come in unit order, so an outer class is always met before its nested classes.
  for (const row of report.rows) {
    const u = row.u;
    const node: MapNode = { id: `u:${row.unit}`, name: u.parent >= 0 ? u.name.slice(u.name.lastIndexOf('.') + 1) : u.name, kind: 'class', unit: row.unit, own: u.loc, level: levelFor(levels.get(row.unit), by), children: [] };
    units.set(row.unit, node);
    const parent = u.parent >= 0 ? units.get(u.parent) : undefined;
    if (parent) {
      node.parent = parent;
      parent.children.push(node);
      parent.own -= u.loc;
      continue;
    }
    let m = modules.get(row.cls.module);
    if (!m) {
      m = { id: `m:${row.cls.module}`, name: modulePath(row.cls.module), kind: 'module', own: 0, children: [], parent: root };
      modules.set(row.cls.module, m);
      root.children.push(m);
    }
    const pkey = `${row.cls.module}|${row.cls.package}`;
    let p = packages.get(pkey);
    if (!p) {
      p = { id: `p:${pkey}`, name: idx ? shortPackage(idx, row.cls.package) : row.cls.package || '(default package)', kind: 'package', own: 0, children: [], parent: m };
      packages.set(pkey, p);
      m.children.push(p);
    }
    node.parent = p;
    p.children.push(node);
  }
  // Every class keeps at least one line so it can be drawn; containers get the LOC-weighted level of their classes.
  const finish = (n: MapNode): { w: number; items: { loc: number; level: Level | undefined }[] } => {
    if (n.kind === 'class') n.own = Math.max(n.children.length ? 0 : 1, n.own);
    const items: { loc: number; level: Level | undefined }[] = n.kind === 'class' ? [{ loc: Math.max(1, n.own), level: n.level }] : [];
    let w = n.own;
    for (const c of n.children) {
      const r = finish(c);
      w += r.w;
      items.push(...r.items);
    }
    if (n.kind !== 'class') n.level = weightedLevel(items);
    return { w, items };
  };
  finish(root);
  return root;
}

/** Finds a node by id (depth-first). */
export function findNode(root: MapNode, id: string): MapNode | undefined {
  if (root.id === id) return root;
  const stack = [...root.children];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.id === id) return n;
    stack.push(...n.children);
  }
  return undefined;
}

export function pathTo(n: MapNode): MapNode[] {
  const out: MapNode[] = [];
  for (let c: MapNode | undefined = n; c; c = c.parent) out.unshift(c);
  return out;
}
