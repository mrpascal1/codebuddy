import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape';
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api.js';
import { ArrowDown, ArrowRight, Group, Loader2, Maximize, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTheme, type Theme } from '@/app/theme/ThemeProvider';
import { elkLayout } from './elkLayout';
import { highlightColors, mix, token } from './palette';

/** What a graph view hands the canvas: plain nodes, edges and boxes, with colours given as keys. */
export interface DrawNode {
  id: string;
  label: string;
  /** Looked up with `colorOf` for the current theme. */
  colorKey: string;
  parent?: string;
  /** Interfaces and annotations: italic label, dashed border. */
  abstract?: boolean;
  /** Outside the project: grey, dashed. */
  muted?: boolean;
}

export interface DrawEdge {
  id: string;
  source: string;
  target: string;
  /** 1 = normal; heavier for api dependencies or many references. */
  weight?: number;
  dash?: 'solid' | 'dashed' | 'dotted';
  inferred?: boolean;
  /** Inheritance: hollow arrowhead. */
  inherits?: boolean;
}

export interface DrawGroup {
  id: string;
  label: string;
  parent?: string;
  colorKey?: string;
}

export interface DrawGraph {
  nodes: DrawNode[];
  edges: DrawEdge[];
  groups: DrawGroup[];
}

export type CanvasSelection = { kind: 'node' | 'edge'; id: string } | null;

interface Props {
  graph: DrawGraph;
  colorOf: (key: string, theme: Theme) => string;
  selection: CanvasSelection;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onClear: () => void;
  /** Double-click a node. */
  onFocus: (id: string) => void;
  testId: string;
  /** e.g. "Module graph with 12 modules and 20 dependencies". */
  ariaLabel: string;
  /** What is being laid out, e.g. "modules", "classes". */
  noun: string;
  groupLabel: { on: string; off: string };
  /** Edge ids drawn as part of a cycle. */
  marked?: ReadonlySet<string>;
  /** Node id → colour key, replacing the nodes' own keys (recolours without a new layout). */
  colorKeys?: ReadonlyMap<string, string>;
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

/** Cytoscape canvas with ELK layout (in a worker), zoom/fit/direction/grouping controls and selection highlighting. */
export function GraphCanvas({ graph, colorOf, selection, onSelectNode, onSelectEdge, onClear, onFocus, testId, ariaLabel, noun, groupLabel, marked, colorKeys }: Props) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [direction, setDirection] = useState<'DOWN' | 'RIGHT'>('DOWN');
  const [grouped, setGrouped] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlers = useRef({ onSelectNode, onSelectEdge, onClear, onFocus });
  handlers.current = { onSelectNode, onSelectEdge, onClear, onFocus };
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const colorRef = useRef(colorOf);
  colorRef.current = colorOf;
  const markedRef = useRef(marked);
  markedRef.current = marked;
  const colorKeysRef = useRef(colorKeys);
  colorKeysRef.current = colorKeys;

  const elementCount = graph.nodes.length + graph.edges.length;
  const webgl = elementCount > WEBGL_THRESHOLD;

  // Create Cytoscape once per renderer type.
  useEffect(() => {
    const cy = cytoscape({
      container: containerRef.current,
      minZoom: 0.03,
      maxZoom: 3,
      boxSelectionEnabled: false,
      ...(webgl ? ({ renderer: { name: 'canvas', webgl: true } } as object) : {}),
    });
    cy.on('tap', 'node[colorKey]', (ev) => handlers.current.onSelectNode(ev.target.id()));
    cy.on('tap', 'edge', (ev) => handlers.current.onSelectEdge(ev.target.id()));
    cy.on('dbltap', 'node[colorKey]', (ev) => handlers.current.onFocus(ev.target.id()));
    cy.on('tap', (ev) => {
      if (ev.target === cy) handlers.current.onClear();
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
    const danger = token('--destructive');
    return [
      {
        selector: 'node[colorKey]',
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
      { selector: 'node[?abstract]', style: { 'font-style': 'italic', 'border-style': 'dashed' } },
      { selector: 'node[?muted]', style: { 'border-style': 'dashed', color: muted } },
      {
        selector: 'node:parent',
        style: {
          shape: 'round-rectangle',
          'background-color': mix(card, fg, 0.03),
          'background-opacity': 1,
          'border-width': 1,
          'border-color': 'data(stroke)',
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
      { selector: 'node:parent[!stroke]', style: { 'border-color': border } },
      {
        selector: 'edge',
        style: {
          width: 'data(width)',
          'line-color': edgeInk,
          'target-arrow-color': edgeInk,
          'target-arrow-shape': 'triangle',
          'arrow-scale': 0.8,
          'curve-style': 'bezier',
        },
      },
      { selector: 'edge[?inherits]', style: { 'target-arrow-fill': 'hollow', 'arrow-scale': 1.1 } },
      { selector: 'edge[dash = "dashed"]', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4] } },
      { selector: 'edge[dash = "dotted"]', style: { 'line-style': 'dotted' } },
      { selector: 'edge[?inferred]', style: { opacity: 0.55, 'line-style': 'dashed', 'line-dash-pattern': [2, 5] } },
      { selector: 'edge[?cycle]', style: { 'line-color': danger, 'target-arrow-color': danger, width: 'data(cycleWidth)', 'z-index': 5 } },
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

  // Lay out and draw whenever the graph, direction or grouping changes.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    let stale = false;
    const groups = grouped ? graph.groups : [];
    const groupIds = new Set(groups.map((g) => g.id));
    const parentOf = (id: string | undefined) => (id && groupIds.has(id) ? id : undefined);
    const sizes = new Map(graph.nodes.map((n) => [n.id, Math.max(56, Math.ceil(textWidth(n.label)) + 28)]));

    // ELK wants a tree: groups nest in groups, nodes sit in their group. Each box is laid out on its own
    // (SEPARATE_CHILDREN), then boxes are arranged by the links between them; laying out the whole hierarchy at once
    // spreads large graphs very wide.
    const options = (extra: Record<string, string> = {}): Record<string, string> => ({
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      // Edges are drawn by Cytoscape, so ELK needn't reserve room for orthogonal routes between layers.
      'elk.edgeRouting': 'POLYLINE',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.spacing.nodeNode': '18',
      // room for group labels, which sit above each group's box
      'elk.spacing.edgeNode': '16',
      'elk.spacing.componentComponent': '36',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST',
      ...extra,
    });
    // A box holding other boxes leaves room at the top for its inner boxes' labels, which sit above them.
    const hasInner = new Set(groups.flatMap((g) => (g.parent ? [g.parent] : [])));
    const elkGroups = new Map<string, ElkNode>(
      groups.map((g) => [
        g.id,
        { id: g.id, layoutOptions: options({ 'elk.padding': `[top=${hasInner.has(g.id) ? 30 : 16},left=14,bottom=14,right=14]` }), children: [], edges: [] },
      ]),
    );
    const root: ElkNode = { id: 'root', layoutOptions: options({ 'elk.hierarchyHandling': 'SEPARATE_CHILDREN' }), children: [], edges: [] };
    const groupParent = new Map(groups.map((g) => [g.id, parentOf(g.parent)]));
    for (const g of groups) {
      const parent = groupParent.get(g.id);
      (parent ? elkGroups.get(parent)! : root).children!.push(elkGroups.get(g.id)!);
    }
    const nodeParent = new Map<string, string | undefined>();
    for (const n of graph.nodes) {
      const parent = parentOf(n.parent);
      nodeParent.set(n.id, parent);
      (parent ? elkGroups.get(parent)! : root).children!.push({ id: n.id, width: sizes.get(n.id)!, height: NODE_H });
    }
    // Each edge goes to the innermost box holding both ends, between the two children of that box that contain them.
    const chain = (id: string): string[] => {
      const out = [id];
      for (let p = elkGroups.has(id) ? groupParent.get(id) : nodeParent.get(id); p; p = groupParent.get(p)) out.push(p);
      out.push('root');
      return out;
    };
    const seen = new Set<string>();
    for (const e of graph.edges) {
      const a = chain(e.source);
      const b = new Set(chain(e.target));
      const lca = a.find((x, i) => i > 0 && b.has(x)) ?? 'root';
      const childA = a[a.indexOf(lca) - 1];
      const bl = chain(e.target);
      const childB = bl[bl.indexOf(lca) - 1];
      if (!childA || !childB || childA === childB) continue;
      const key = `${childA}>${childB}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const container = lca === 'root' ? root : elkGroups.get(lca)!;
      container.edges!.push({ id: `elk:${key}`, sources: [childA], targets: [childB] } satisfies ElkExtendedEdge);
    }

    setBusy(true);
    setError(null);
    elkLayout(root)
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
        const card = token('--card');
        const els: ElementDefinition[] = [];
        // Groups with nothing in them (all members filtered away) are left out; Cytoscape would draw them as nodes.
        const used = new Set<string>();
        for (const n of graph.nodes) for (let p = parentOf(n.parent); p && !used.has(p); p = parentOf(groups.find((g) => g.id === p)?.parent)) used.add(p);
        for (const g of groups) {
          if (!used.has(g.id)) continue;
          els.push({ group: 'nodes', data: { id: g.id, label: g.label, parent: parentOf(g.parent), groupKey: g.colorKey, stroke: g.colorKey ? colorRef.current(g.colorKey, theme) : undefined } });
        }
        for (const n of graph.nodes) {
          const key = colorKeysRef.current?.get(n.id) ?? n.colorKey;
          const stroke = colorRef.current(key, theme);
          els.push({
            group: 'nodes',
            data: {
              id: n.id,
              colorKey: key,
              ownKey: n.colorKey,
              label: n.label,
              w: sizes.get(n.id),
              stroke,
              fill: n.muted ? card : mix(card, stroke, theme === 'light' ? 0.12 : 0.22),
              parent: parentOf(n.parent),
              abstract: n.abstract,
              muted: n.muted,
            },
            position: pos.get(n.id) ?? { x: 0, y: 0 },
          });
        }
        for (const e of graph.edges) {
          const width = 1.25 * (e.weight ?? 1);
          els.push({
            group: 'edges',
            data: { id: e.id, source: e.source, target: e.target, width, cycleWidth: Math.max(2, width), dash: e.dash ?? 'solid', inferred: e.inferred, inherits: e.inherits, cycle: markedRef.current?.has(e.id) || undefined },
          });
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
  }, [graph, direction, grouped, webgl]);

  // Recolor on theme change without a new layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const card = token('--card');
    cy.nodes('[colorKey]').forEach((n) => {
      const stroke = colorRef.current(n.data('colorKey'), theme);
      n.data({ stroke, fill: n.data('muted') ? card : mix(card, stroke, theme === 'light' ? 0.12 : 0.22) });
    });
    cy.nodes('[groupKey]').forEach((n) => {
      n.data({ stroke: colorRef.current(n.data('groupKey'), theme) });
    });
  }, [theme]);

  useEffect(() => {
    const cy = cyRef.current;
    if (cy) applySelection(cy, selection, true);
  }, [selection]);

  // New colour keys (e.g. colour by metric) without a new layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const card = token('--card');
    cy.batch(() =>
      cy.nodes('[colorKey]').forEach((n) => {
        const key = colorKeys?.get(n.id()) ?? n.data('ownKey');
        const stroke = colorRef.current(key, theme);
        n.data({ colorKey: key, stroke, fill: n.data('muted') ? card : mix(card, stroke, theme === 'light' ? 0.12 : 0.22) });
      }),
    );
    // theme changes are handled by the recolouring effect above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorKeys]);

  // Cycle marks change without a new layout.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => cy.edges().forEach((e) => void e.data('cycle', marked?.has(e.id()) || undefined)));
  }, [marked]);

  const zoomBy = (f: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.animate({ zoom: { level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } }, duration: 150 });
  };

  return (
    <div
      className="relative size-full overflow-hidden bg-background"
      data-testid={testId}
      data-nodes={graph.nodes.length}
      data-links={graph.edges.length}
      data-cycle-links={marked ? graph.edges.filter((e) => marked.has(e.id)).length : 0}
      data-busy={busy}
    >
      <div ref={containerRef} className="size-full" role="img" aria-label={ariaLabel} />
      {busy && (
        <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
          <span className="flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
            <Loader2 className="size-3.5 animate-spin" /> Laying out {graph.nodes.length.toLocaleString()} {noun}…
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
        <CanvasButton label={grouped ? groupLabel.off : groupLabel.on} pressed={grouped} onClick={() => setGrouped((g) => !g)}>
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

function applySelection(cy: Core, selection: CanvasSelection, center = false) {
  cy.batch(() => {
    cy.elements().removeClass('faded out in picked');
    if (!selection) return;
    const el = cy.getElementById(selection.id);
    if (el.empty()) return;
    if (selection.kind === 'node') {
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
