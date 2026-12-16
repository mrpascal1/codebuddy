import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape';
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api.js';
import { ArrowDown, ArrowRight, Group, Loader2, Maximize, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ModuleGraphView } from '@/core/graph/moduleGraph';
import type { Module } from '@/core/model';
import { useTheme } from '@/app/theme/ThemeProvider';
import { elkLayout } from './elkLayout';
import { highlightColors, kindColor, mix, token } from './palette';

export type GraphSelection = { type: 'module'; id: string } | { type: 'link'; id: string } | null;

interface Props {
  view: ModuleGraphView;
  selection: GraphSelection;
  onSelect: (s: GraphSelection) => void;
  /** Double-click: focus the graph on this module. */
  onFocus: (id: string) => void;
}

const NODE_H = 30;
const FONT = '500 12px "Geist Variable", ui-sans-serif, system-ui, sans-serif';
/** Above this many elements the WebGL renderer is used. */
const WEBGL_THRESHOLD = 1500;

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, font = FONT): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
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

export function ModuleGraphCanvas({ view, selection, onSelect, onFocus }: Props) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [direction, setDirection] = useState<'DOWN' | 'RIGHT'>('DOWN');
  const [grouped, setGrouped] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlers = useRef({ onSelect, onFocus });
  handlers.current = { onSelect, onFocus };
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const elementCount = view.modules.length + view.links.length;
  const webgl = elementCount > WEBGL_THRESHOLD;

  // Create Cytoscape once per renderer type.
  useEffect(() => {
    const cy = cytoscape({
      container: containerRef.current,
      minZoom: 0.05,
      maxZoom: 3,
      boxSelectionEnabled: false,
      autoungrabify: false,
      ...(webgl ? ({ renderer: { name: 'canvas', webgl: true } } as object) : {}),
    });
    cy.on('tap', 'node[kind]', (ev) => handlers.current.onSelect({ type: 'module', id: ev.target.id() }));
    cy.on('tap', 'edge', (ev) => handlers.current.onSelect({ type: 'link', id: ev.target.id() }));
    cy.on('dbltap', 'node[kind]', (ev) => handlers.current.onFocus(ev.target.id()));
    cy.on('tap', (ev) => {
      if (ev.target === cy) handlers.current.onSelect(null);
    });
    cyRef.current = cy;
    // Cytoscape only watches the window; panels can resize the canvas on their own.
    const ro = new ResizeObserver(() => cy.resize());
    if (containerRef.current) ro.observe(containerRef.current);
    return () => {
      ro.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [webgl]);

  const style = useMemo<StylesheetJson>(() => {
    if (typeof document === 'undefined') return [];
    const fg = token('--foreground');
    const muted = token('--muted-foreground');
    const card = token('--card');
    const bg = token('--background');
    const border = token('--border');
    const hl = highlightColors(theme);
    const edgeInk = mix(muted, bg, 0.25);
    return [
      {
        selector: 'node[kind]',
        style: {
          shape: 'round-rectangle',
          width: 'data(w)',
          height: NODE_H,
          'background-color': 'data(fill)',
          'border-width': 1.5,
          'border-color': 'data(stroke)',
          label: 'data(label)',
          color: fg,
          'font-family': '"Geist Variable", ui-sans-serif, system-ui, sans-serif',
          'font-size': 12,
          'font-weight': 500,
          'text-valign': 'center',
          'text-halign': 'center',
          'min-zoomed-font-size': 6,
        },
      },
      {
        selector: 'node:parent',
        style: {
          shape: 'round-rectangle',
          'background-color': mix(card, fg, 0.03),
          'background-opacity': 1,
          'border-width': 1,
          'border-color': border,
          'border-style': 'dashed',
          label: 'data(label)',
          color: muted,
          'font-size': 11,
          'font-weight': 600,
          'text-valign': 'top',
          'text-halign': 'center',
          'text-margin-y': -4,
          padding: '14px',
        },
      },
      {
        selector: 'edge',
        style: {
          width: 1.25,
          'line-color': edgeInk,
          'target-arrow-color': edgeInk,
          'target-arrow-shape': 'triangle',
          'arrow-scale': 0.8,
          'curve-style': 'bezier',
        },
      },
      { selector: 'edge[category = "api"]', style: { width: 2.25 } },
      { selector: 'edge[dash = "dashed"]', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4] } },
      { selector: 'edge[dash = "dotted"]', style: { 'line-style': 'dotted' } },
      { selector: 'edge[?inferred]', style: { opacity: 0.55, 'line-style': 'dashed', 'line-dash-pattern': [2, 5] } },
      { selector: '.faded', style: { opacity: 0.15 } },
      { selector: 'edge.faded', style: { opacity: 0.06 } },
      { selector: 'edge.out', style: { 'line-color': hl.out, 'target-arrow-color': hl.out, opacity: 1, width: 2.25, 'z-index': 10 } },
      { selector: 'edge.in', style: { 'line-color': hl.in, 'target-arrow-color': hl.in, opacity: 1, width: 2.25, 'z-index': 10 } },
      { selector: 'edge.picked', style: { 'line-color': fg, 'target-arrow-color': fg, width: 3, opacity: 1, 'z-index': 20 } },
      {
        selector: 'node.picked',
        style: { 'border-width': 3, 'underlay-color': 'data(stroke)', 'underlay-padding': 5, 'underlay-opacity': 0.25, 'underlay-shape': 'round-rectangle' },
      },
    ] as StylesheetJson;
  }, [theme]);

  useEffect(() => {
    cyRef.current?.style(style);
  }, [style, webgl]);

  // Lay out and draw whenever the visible graph, direction or grouping changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    let stale = false;
    const groups = grouped ? groupsOf(view.modules) : new Map<string, { label: string; members: Module[] }>();
    const groupOf = new Map<string, string>();
    for (const [k, g] of groups) for (const m of g.members) groupOf.set(m.id, k);
    const card = token('--card');
    const sizes = new Map(view.modules.map((m) => [m.id, Math.max(64, Math.ceil(textWidth(nodeLabel(m, groupOf.get(m.id)))) + 28)]));

    const elkNode = (m: Module): ElkNode => ({ id: m.id, width: sizes.get(m.id)!, height: NODE_H });
    const top: ElkNode[] = view.modules.filter((m) => !groupOf.has(m.id)).map(elkNode);
    for (const [k, g] of groups) {
      top.push({
        id: k,
        layoutOptions: { 'elk.padding': '[top=14,left=14,bottom=14,right=14]' },
        children: g.members.map(elkNode),
      });
    }
    const edges: ElkExtendedEdge[] = view.links.map((l) => ({ id: l.id, sources: [l.from], targets: [l.to] }));
    const graph: ElkNode = {
      id: 'root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        // Edges are drawn by Cytoscape, so ELK needn't reserve room for orthogonal routes between layers.
        'elk.edgeRouting': 'POLYLINE',
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.layered.spacing.nodeNodeBetweenLayers': '64',
        'elk.spacing.nodeNode': '18',
        // room for group labels, which sit above each group's box
        'elk.spacing.edgeNode': '16',
        'elk.spacing.componentComponent': '40',
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST',
      },
      children: top,
      edges,
    };

    setBusy(true);
    setError(null);
    elkLayout(graph)
      .then((out) => {
        if (stale || !cyRef.current) return;
        const pos = new Map<string, { x: number; y: number }>();
        const walk = (n: ElkNode, ox: number, oy: number) => {
          for (const c of n.children ?? []) {
            const x = ox + (c.x ?? 0);
            const y = oy + (c.y ?? 0);
            if (!c.children?.length) pos.set(c.id, { x: x + (c.width ?? 0) / 2, y: y + (c.height ?? 0) / 2 });
            walk(c, x, y);
          }
        };
        walk(out, 0, 0);
        const els: ElementDefinition[] = [];
        for (const [k, g] of groups) els.push({ group: 'nodes', data: { id: k, label: g.label } });
        for (const m of view.modules) {
          const stroke = kindColor(m.kind, theme);
          els.push({
            group: 'nodes',
            data: { id: m.id, kind: m.kind, label: nodeLabel(m, groupOf.get(m.id)), w: sizes.get(m.id), stroke, fill: mix(card, stroke, theme === 'light' ? 0.12 : 0.22), parent: groupOf.get(m.id) },
            position: pos.get(m.id) ?? { x: 0, y: 0 },
          });
        }
        for (const l of view.links) {
          const dash = l.testOnly ? 'dotted' : l.category === 'api' || l.category === 'implementation' ? 'solid' : 'dashed';
          els.push({ group: 'edges', data: { id: l.id, source: l.from, target: l.to, category: l.category, dash, inferred: l.inferred } });
        }
        cy.batch(() => {
          cy.elements().remove();
          cy.add(els);
        });
        fitGraph(cy);
        setBusy(false);
        applySelection(cy, selectionRef.current);
      })
      .catch((e: unknown) => {
        if (stale) return;
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      stale = true;
    };
    // theme only changes colors, handled by recoloring below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, direction, grouped, webgl]);

  // Recolor nodes on theme change without a new layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const card = token('--card');
    cy.nodes('[kind]').forEach((n) => {
      const stroke = kindColor(n.data('kind'), theme);
      n.data({ stroke, fill: mix(card, stroke, theme === 'light' ? 0.12 : 0.22) });
    });
  }, [theme]);

  useEffect(() => {
    const cy = cyRef.current;
    if (cy) applySelection(cy, selection, true);
  }, [selection]);

  const zoomBy = (f: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.animate({ zoom: { level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } }, duration: 150 });
  };

  return (
    <div className="relative size-full overflow-hidden bg-background" data-testid="module-graph" data-nodes={view.modules.length} data-links={view.links.length} data-busy={busy}>
      <div ref={containerRef} className="size-full" role="img" aria-label={`Module graph with ${view.modules.length} modules and ${view.links.length} dependencies`} />
      {busy && (
        <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
          <span className="flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
            <Loader2 className="size-3.5 animate-spin" /> Laying out {view.modules.length.toLocaleString()} modules…
          </span>
        </div>
      )}
      {error && (
        <div className="absolute inset-x-0 top-3 flex justify-center">
          <span className="rounded-md border border-destructive/40 bg-card px-3 py-1 text-xs text-destructive">Layout failed: {error}</span>
        </div>
      )}
      <div className="absolute top-3 right-3 flex flex-col gap-1 rounded-lg border bg-card p-1 shadow-sm">
        <CanvasButton label="Zoom in" onClick={() => zoomBy(1.25)}>
          <Plus />
        </CanvasButton>
        <CanvasButton label="Zoom out" onClick={() => zoomBy(0.8)}>
          <Minus />
        </CanvasButton>
        <CanvasButton label="Fit to screen" onClick={() => cyRef.current && fitGraph(cyRef.current)}>
          <Maximize />
        </CanvasButton>
        <div className="mx-1 my-0.5 h-px bg-border" />
        <CanvasButton label={direction === 'DOWN' ? 'Lay out left to right' : 'Lay out top to bottom'} onClick={() => setDirection((d) => (d === 'DOWN' ? 'RIGHT' : 'DOWN'))}>
          {direction === 'DOWN' ? <ArrowRight /> : <ArrowDown />}
        </CanvasButton>
        <CanvasButton label={grouped ? 'Ungroup folders' : 'Group by folder'} pressed={grouped} onClick={() => setGrouped((g) => !g)}>
          <Group />
        </CanvasButton>
      </div>
    </div>
  );
}

function CanvasButton({ label, onClick, children, pressed }: { label: string; onClick: () => void; children: React.ReactNode; pressed?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={pressed ? 'secondary' : 'ghost'} size="icon-sm" aria-label={label} aria-pressed={pressed} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Fits the whole graph, but never zooms past 1.25× so small graphs keep a readable size. */
function fitGraph(cy: Core) {
  cy.fit(undefined, 32);
  if (cy.zoom() > 1.25) {
    cy.zoom(1.25);
    cy.center();
  }
}

function applySelection(cy: Core, selection: GraphSelection, center = false) {
  cy.batch(() => {
    cy.elements().removeClass('faded out in picked');
    if (!selection) return;
    const el = cy.getElementById(selection.id);
    if (el.empty()) return;
    if (selection.type === 'module') {
      const outgoing = el.outgoers('edge');
      const incoming = el.incomers('edge');
      const keep = el.union(outgoing).union(incoming).union(outgoing.targets()).union(incoming.sources());
      cy.elements().not(keep).not(':parent').addClass('faded');
      outgoing.addClass('out');
      incoming.addClass('in');
      el.addClass('picked');
    } else {
      const keep = el.union(el.connectedNodes());
      cy.elements().not(keep).not(':parent').addClass('faded');
      el.addClass('picked');
    }
  });
  if (center) {
    const el = cy.getElementById(selection?.id ?? '');
    if (el.nonempty()) {
      const ext = cy.extent();
      const bb = el.boundingBox();
      const inside = bb.x1 >= ext.x1 && bb.x2 <= ext.x2 && bb.y1 >= ext.y1 && bb.y2 <= ext.y2;
      if (!inside) cy.animate({ center: { eles: el }, duration: 250 });
    }
  }
}
