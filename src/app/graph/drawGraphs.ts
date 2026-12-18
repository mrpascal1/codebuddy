import { groupOfNode, codeIndex, type CodeGraphView, type CodeLevel } from '@/core/graph/codeGraph';
import { diGroupOfNode, type DiGraphView, type DiLevel } from '@/core/graph/diGraph';
import type { ModuleGraphView } from '@/core/graph/moduleGraph';
import type { Module, ModuleKind, ProjectModel } from '@/core/model';
import type { DrawGraph } from './GraphCanvas';
import { kindColor, rampColor } from './palette';

/**
 * The graphs each view draws, as plain functions so the export dialog builds exactly what the canvas shows, even
 * for a view that isn't open.
 */

/** Groups modules by included build, or by first path segment when two or more share it. */
function moduleGroups(modules: Module[]): Map<string, { label: string; members: Module[] }> {
  const groups = new Map<string, { label: string; members: Module[] }>();
  for (const m of modules) {
    const segs = m.path.split(':').filter(Boolean);
    const key = m.build ? `build:${m.build}` : segs.length > 1 ? `seg:${segs[0]}` : '';
    if (!key) continue;
    const g = groups.get(key) ?? { label: m.build ? `${m.build} (included build)` : `:${segs[0]}`, members: [] };
    g.members.push(m);
    groups.set(key, g);
  }
  for (const [k, g] of groups) if (g.members.length < 2 && !k.startsWith('build:')) groups.delete(k);
  return groups;
}

function moduleLabel(m: Module, groupKey: string | undefined): string {
  if (groupKey?.startsWith('seg:')) return m.path.split(':').filter(Boolean).slice(1).join(':');
  if (m.build) return m.path === ':' ? '(root)' : m.path;
  return m.path === ':' ? `: (root)` : m.path;
}

export const moduleColor = (key: string, theme: 'light' | 'dark') =>
  key.startsWith('q:') ? (key === 'q:none' ? (theme === 'light' ? '#8a8a8a' : '#7a7a7a') : rampColor(Number(key.slice(2)), theme)) : kindColor(key as ModuleKind, theme);

/** Modules coloured by kind, grouped by folder or included build. */
export function moduleDrawGraph(view: ModuleGraphView): DrawGraph {
  const groups = moduleGroups(view.modules);
  const groupOf = new Map<string, string>();
  for (const [k, g] of groups) for (const m of g.members) groupOf.set(m.id, k);
  return {
    groups: [...groups].map(([id, g]) => ({ id, label: g.label })),
    nodes: view.modules.map((m) => ({ id: m.id, label: moduleLabel(m, groupOf.get(m.id)), colorKey: m.kind, parent: groupOf.get(m.id) })),
    edges: view.links.map((l) => ({
      id: l.id,
      source: l.from,
      target: l.to,
      weight: l.category === 'api' ? 1.8 : 1,
      dash: l.testOnly ? 'dotted' : l.category === 'api' || l.category === 'implementation' ? 'solid' : 'dashed',
      inferred: l.inferred,
      kindLabel: l.testOnly ? 'tests' : l.category,
    })),
  };
}

/** Metric step colour keys for the module graph's "colour by". */
export function moduleColorKeys(view: ModuleGraphView, steps: ReadonlyMap<string, number | undefined> | undefined): Map<string, string> | undefined {
  if (!steps) return undefined;
  return new Map(view.modules.map((m) => [m.id, steps.get(m.id) === undefined ? 'q:none' : `q:${steps.get(m.id)}`]));
}

export const codeColor = (key: string, theme: 'light' | 'dark') => kindColor(key as ModuleKind, theme);

export function codeDrawGraph(model: ProjectModel, view: CodeGraphView, level: CodeLevel): DrawGraph {
  const idx = codeIndex(model);
  if (!idx) return { nodes: [], edges: [], groups: [] };
  return {
    groups: view.groups.map((g) => ({ id: g.id, label: g.label, parent: g.parent, colorKey: g.moduleKind })),
    nodes: view.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      colorKey: n.type === 'external' ? 'external' : (idx.moduleKind.get(n.module) ?? 'unknown'),
      parent: groupOfNode(level, n),
      abstract: n.kind === 'interface' || n.kind === 'annotation',
      muted: n.type === 'external',
    })),
    edges: view.links.map((l) => {
      const inherits = l.kinds.includes('extends') || l.kinds.includes('implements');
      return {
        id: l.id,
        source: l.from,
        target: l.to,
        weight: l.count >= 50 ? 2 : l.count >= 10 ? 1.5 : 1,
        inherits,
        inferred: l.inferred,
        dash: l.to.startsWith('x:') ? 'dashed' : 'solid',
        kindLabel: inherits ? 'inherits' : undefined,
      };
    }),
  };
}

export function diDrawGraph(view: DiGraphView, level: DiLevel): DrawGraph {
  return {
    groups: view.groups.map((g) => ({ id: g.id, label: g.label, parent: g.parent, colorKey: g.kind === 'missing' ? 'missing' : g.kind === 'builtin' || g.kind === 'framework' || g.kind === 'unscoped' ? undefined : g.kind })),
    nodes: view.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      colorKey: n.category,
      parent: diGroupOfNode(level, n, view),
      abstract: n.category === 'site' || n.category === 'missing',
      muted: n.category === 'builtin' || n.category === 'unscoped',
    })),
    edges: view.links.map((l) => {
      const inherits = l.kinds.includes('installed-in') || l.kinds.includes('child-of');
      return {
        id: l.id,
        source: l.from,
        target: l.to,
        weight: l.needs.length >= 20 ? 2 : l.needs.length >= 5 ? 1.5 : 1,
        inherits,
        inferred: l.inferred,
        dash: l.to.startsWith('m:') || l.to.startsWith('n:') ? 'dashed' : l.kinds.includes('needs') ? 'solid' : 'dotted',
        kindLabel: l.kinds.includes('needs') ? undefined : l.kinds.join(', '),
      };
    }),
  };
}
