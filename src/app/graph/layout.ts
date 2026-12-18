import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api.js';
import type { Box } from '@/core/export/scene';
import { abortError, elkLayout } from './elkLayout';
import type { DrawGraph, DrawGroup } from './GraphCanvas';

export const NODE_H = 30;
export const NODE_FONT = '500 12px "Geist Variable", ui-sans-serif, system-ui, sans-serif';

export type LayoutDirection = 'DOWN' | 'RIGHT';

/** How a graph view is laid out; kept by the workspace so exports match the screen. */
export interface LayoutOptions {
  direction: LayoutDirection;
  grouped: boolean;
}

export const DEFAULT_LAYOUT: LayoutOptions = { direction: 'DOWN', grouped: true };

let measureCtx: CanvasRenderingContext2D | null = null;
export function textWidth(text: string, font = NODE_FONT): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 7;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

export const nodeWidth = (label: string) => Math.max(56, Math.ceil(textWidth(label)) + 28);

export interface GraphLayout {
  /** Node boxes (top-left corner). */
  nodes: Map<string, Box>;
  /** Group boxes, for the groups that hold at least one node, outermost first. */
  groups: Map<string, Box>;
  /** Groups drawn (others are empty after filtering). */
  usedGroups: DrawGroup[];
  /** Node id → its group, when grouped. */
  parentOf: Map<string, string | undefined>;
  width: number;
  height: number;
}

/** Finished layouts kept for the session (in memory only), so going back to a view or exporting it is instant. */
const CACHE_SIZE = 30;
const done = new Map<string, ElkNode>();
/** Layouts in progress, shared by everyone asking for the same graph; stopped when the last of them gives up. */
const running = new Map<string, { result: Promise<ElkNode>; stop: AbortController; users: number }>();

function cachedLayout(root: ElkNode, signal?: AbortSignal): Promise<ElkNode> {
  const key = JSON.stringify(root);
  const hit = done.get(key);
  if (hit) {
    // Most recently used last.
    done.delete(key);
    done.set(key, hit);
    return Promise.resolve(hit);
  }
  let job = running.get(key);
  if (!job) {
    const stop = new AbortController();
    const result = elkLayout(root, stop.signal).then((out) => {
      done.set(key, out);
      if (done.size > CACHE_SIZE) done.delete(done.keys().next().value!);
      return out;
    });
    result.then(
      () => running.delete(key),
      () => running.delete(key),
    );
    job = { result, stop, users: 0 };
    running.set(key, job);
  }
  const mine = job;
  mine.users++;
  return new Promise<ElkNode>((resolve, reject) => {
    let settled = false;
    const leave = () => {
      if (settled) return;
      settled = true;
      if (--mine.users === 0) mine.stop.abort();
      reject(abortError());
    };
    if (signal?.aborted) return leave();
    signal?.addEventListener('abort', leave, { once: true });
    mine.result.then(
      (out) => {
        if (settled) return;
        settled = true;
        mine.users--;
        signal?.removeEventListener('abort', leave);
        resolve(out);
      },
      (e: unknown) => {
        if (settled) return;
        settled = true;
        mine.users--;
        signal?.removeEventListener('abort', leave);
        reject(e);
      },
    );
  });
}

/**
 * Lays a graph out with ELK (in a worker). Results are cached by the graph's content and options; `signal` cancels
 * this caller's interest. ELK wants a tree: groups nest in groups, nodes sit in their group. Each
 * box is laid out on its own (SEPARATE_CHILDREN), then boxes are arranged by the links between them; laying out the
 * whole hierarchy at once spreads large graphs very wide.
 */
export async function layoutGraph(graph: DrawGraph, { direction, grouped }: LayoutOptions, signal?: AbortSignal): Promise<GraphLayout> {
  const groups = grouped ? graph.groups : [];
  const groupIds = new Set(groups.map((g) => g.id));
  const parentOf = (id: string | undefined) => (id && groupIds.has(id) ? id : undefined);
  const sizes = new Map(graph.nodes.map((n) => [n.id, nodeWidth(n.label)]));

  const options = (extra: Record<string, string> = {}): Record<string, string> => ({
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    // Edges are drawn as straight or curved lines, so ELK needn't reserve room for orthogonal routes between layers.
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
    groups.map((g) => [g.id, { id: g.id, layoutOptions: options({ 'elk.padding': `[top=${hasInner.has(g.id) ? 30 : 16},left=14,bottom=14,right=14]` }), children: [], edges: [] }]),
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

  const out = await cachedLayout(root, signal);
  // Groups with nothing in them (all members filtered away) are left out.
  const used = new Set<string>();
  for (const n of graph.nodes) for (let p = parentOf(n.parent); p && !used.has(p); p = groupParent.get(p)) used.add(p);
  const nodes = new Map<string, Box>();
  const boxes = new Map<string, Box>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      const box = { x, y, w: c.width ?? 0, h: c.height ?? 0 };
      if (elkGroups.has(c.id)) {
        if (used.has(c.id)) boxes.set(c.id, box);
      } else nodes.set(c.id, box);
      walk(c, x, y);
    }
  };
  walk(out, 0, 0);
  return {
    nodes,
    groups: boxes,
    usedGroups: groups.filter((g) => used.has(g.id)),
    parentOf: nodeParent,
    width: out.width ?? 0,
    height: out.height ?? 0,
  };
}
