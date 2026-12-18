import { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape';
import { ArrowDown, ArrowRight, Group, Loader2, Maximize, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTheme, type Theme } from '@/app/theme/ThemeProvider';
import { DEFAULT_LAYOUT, NODE_H, layoutGraph, type LayoutOptions } from './layout';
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
  /** What kind of link it is, in words, for the text exports (e.g. `api`, `inherits`). */
  kindLabel?: string;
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
  /** Direction and grouping, kept by the workspace so exports match. */
  layout?: LayoutOptions;
  onLayout?: (l: LayoutOptions) => void;
}

/** Above this many elements the WebGL renderer is used. */
const WEBGL_THRESHOLD = 1500;

/** Cytoscape canvas with ELK layout (in a worker), zoom/fit/direction/grouping controls and selection highlighting. */
export function GraphCanvas({ graph, colorOf, selection, onSelectNode, onSelectEdge, onClear, onFocus, testId, ariaLabel, noun, groupLabel, marked, colorKeys, layout, onLayout }: Props) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  // Uncontrolled when the workspace doesn't keep the layout options.
  const [ownLayout, setOwnLayout] = useState<LayoutOptions>(DEFAULT_LAYOUT);
  const { direction, grouped } = layout ?? ownLayout;
  const setLayout = (l: LayoutOptions) => (onLayout ? onLayout(l) : setOwnLayout(l));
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
    setBusy(true);
    setError(null);
    layoutGraph(graph, { direction, grouped })
      .then((laid) => {
        if (stale || !cyRef.current) return;
        const parentOf = (id: string | undefined) => (id && laid.groups.has(id) ? id : undefined);
        const pos = new Map([...laid.nodes].map(([id, b]) => [id, { x: b.x + b.w / 2, y: b.y + b.h / 2 }]));
        const sizes = new Map([...laid.nodes].map(([id, b]) => [id, b.w]));
        const card = token('--card');
        const els: ElementDefinition[] = [];
        // Groups with nothing in them (all members filtered away) are left out; Cytoscape would draw them as nodes.
        for (const g of groups) {
          if (!laid.groups.has(g.id)) continue;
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
        <CanvasButton label={direction === 'DOWN' ? 'Lay out left to right' : 'Lay out top to bottom'} onClick={() => setLayout({ direction: direction === 'DOWN' ? 'RIGHT' : 'DOWN', grouped })}>
          {direction === 'DOWN' ? <ArrowRight /> : <ArrowDown />}
        </CanvasButton>
        <CanvasButton label={grouped ? groupLabel.off : groupLabel.on} pressed={grouped} onClick={() => setLayout({ direction, grouped: !grouped })}>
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
