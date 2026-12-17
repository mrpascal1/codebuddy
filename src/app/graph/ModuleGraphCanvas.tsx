import { useMemo } from 'react';
import type { ModuleGraphView } from '@/core/graph/moduleGraph';
import type { Module, ModuleKind } from '@/core/model';
import { GraphCanvas, type DrawGraph } from './GraphCanvas';
import { kindColor, rampColor } from './palette';

export type GraphSelection = { type: 'module'; id: string } | { type: 'link'; id: string } | null;

interface Props {
  view: ModuleGraphView;
  selection: GraphSelection;
  onSelect: (s: GraphSelection) => void;
  /** Double-click: focus the graph on this module. */
  onFocus: (id: string) => void;
  /** Link ids drawn as part of a cycle. */
  marked?: ReadonlySet<string>;
  /** Colour nodes by a metric step (0–4) instead of by kind; modules without a value are grey. */
  steps?: ReadonlyMap<string, number | undefined>;
}

/** Groups modules by included build, or by first path segment when two or more share it. */
function groupsOf(modules: Module[]): Map<string, { label: string; members: Module[] }> {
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

function nodeLabel(m: Module, groupKey: string | undefined): string {
  if (groupKey?.startsWith('seg:')) return m.path.split(':').filter(Boolean).slice(1).join(':');
  if (m.build) return m.path === ':' ? '(root)' : m.path;
  return m.path === ':' ? `: (root)` : m.path;
}

export const moduleColor = (key: string, theme: 'light' | 'dark') =>
  key.startsWith('q:') ? (key === 'q:none' ? (theme === 'light' ? '#8a8a8a' : '#7a7a7a') : rampColor(Number(key.slice(2)), theme)) : kindColor(key as ModuleKind, theme);

/** The module graph: modules coloured by kind, grouped by folder or included build. */
export function ModuleGraphCanvas({ view, selection, onSelect, onFocus, marked, steps }: Props) {
  const graph = useMemo<DrawGraph>(() => {
    const groups = groupsOf(view.modules);
    const groupOf = new Map<string, string>();
    for (const [k, g] of groups) for (const m of g.members) groupOf.set(m.id, k);
    return {
      groups: [...groups].map(([id, g]) => ({ id, label: g.label })),
      nodes: view.modules.map((m) => ({ id: m.id, label: nodeLabel(m, groupOf.get(m.id)), colorKey: m.kind, parent: groupOf.get(m.id) })),
      edges: view.links.map((l) => ({
        id: l.id,
        source: l.from,
        target: l.to,
        weight: l.category === 'api' ? 1.8 : 1,
        dash: l.testOnly ? 'dotted' : l.category === 'api' || l.category === 'implementation' ? 'solid' : 'dashed',
        inferred: l.inferred,
      })),
    };
  }, [view]);
  const colorKeys = useMemo(() => {
    if (!steps) return undefined;
    return new Map(view.modules.map((m) => [m.id, steps.get(m.id) === undefined ? 'q:none' : `q:${steps.get(m.id)}`]));
  }, [view, steps]);

  return (
    <GraphCanvas
      graph={graph}
      colorOf={moduleColor}
      selection={selection ? { kind: selection.type === 'module' ? 'node' : 'edge', id: selection.id } : null}
      onSelectNode={(id) => onSelect({ type: 'module', id })}
      onSelectEdge={(id) => onSelect({ type: 'link', id })}
      onClear={() => onSelect(null)}
      onFocus={onFocus}
      testId="module-graph"
      ariaLabel={`Module graph with ${view.modules.length} modules and ${view.links.length} dependencies`}
      noun="modules"
      groupLabel={{ on: 'Group by folder', off: 'Ungroup folders' }}
      marked={marked}
      colorKeys={colorKeys}
    />
  );
}
