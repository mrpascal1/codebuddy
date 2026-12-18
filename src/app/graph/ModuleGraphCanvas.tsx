import { useMemo } from 'react';
import type { ModuleGraphView } from '@/core/graph/moduleGraph';
import { moduleColor, moduleColorKeys, moduleDrawGraph } from './drawGraphs';
import { GraphCanvas, type DrawGraph } from './GraphCanvas';
import type { LayoutOptions } from './layout';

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
  layout: LayoutOptions;
  onLayout: (l: LayoutOptions) => void;
}

/** The module graph: modules coloured by kind, grouped by folder or included build. */
export function ModuleGraphCanvas({ view, selection, onSelect, onFocus, marked, steps, layout, onLayout }: Props) {
  const graph = useMemo<DrawGraph>(() => moduleDrawGraph(view), [view]);
  const colorKeys = useMemo(() => moduleColorKeys(view, steps), [view, steps]);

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
      layout={layout}
      onLayout={onLayout}
    />
  );
}
