import { hierarchy, pack, partition, treemap, treemapSquarify, type HierarchyCircularNode, type HierarchyRectangularNode } from 'd3-hierarchy';
import type { MapKind, MapNode } from './qualityModel';

export type RectNode = HierarchyRectangularNode<MapNode>;
export type CircleNode = HierarchyCircularNode<MapNode>;
export type Laid =
  | { kind: 'treemap'; nodes: RectNode[] }
  | { kind: 'sunburst'; nodes: RectNode[]; ring: number; cx: number; cy: number }
  | { kind: 'circles'; nodes: CircleNode[] };

/** Height of a container's name strip in the treemap. */
export const HEADER = 16;

/** Lays the map out in a w×h box; shared by the canvas and the image export. */
export function layoutMap(root: MapNode, kind: MapKind, w: number, h: number): Laid {
  const hr = hierarchy<MapNode>(root, (n) => n.children)
    .sum((n) => Math.max(0, n.own))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  if (kind === 'treemap') {
    const t = treemap<MapNode>()
      .tile(treemapSquarify)
      .size([w, h])
      .paddingInner(2)
      .paddingOuter((d) => (d.depth === 0 ? 0 : 2))
      .paddingTop((d) => (d.depth === 0 ? 0 : HEADER));
    return { kind: 'treemap', nodes: t(hr).descendants() };
  }
  if (kind === 'sunburst') {
    const r = Math.max(10, Math.min(w, h) / 2 - 4);
    const p = partition<MapNode>().size([2 * Math.PI, hr.height + 1])(hr);
    return { kind: 'sunburst', nodes: p.descendants(), ring: r / (hr.height + 1), cx: w / 2, cy: h / 2 };
  }
  const c = pack<MapNode>().size([w, h]).padding(3)(hr);
  return { kind: 'circles', nodes: c.descendants() };
}
