/**
 * A laid-out, coloured graph ready to be written out: every position and colour is already worked out, so the
 * writers here need no layout engine, theme or DOM.
 */

export interface Box {
  /** Top-left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneNode extends Box {
  id: string;
  label: string;
  stroke: string;
  fill: string;
  ink: string;
  dashed?: boolean;
  italic?: boolean;
}

export interface SceneGroup extends Box {
  id: string;
  label: string;
  stroke: string;
  fill: string;
  ink: string;
}

export interface SceneEdge {
  id: string;
  source: string;
  target: string;
  color: string;
  width: number;
  /** SVG dash pattern; none = solid. */
  dash?: number[];
  opacity?: number;
  /** Inheritance-like links: hollow arrowhead. */
  hollow?: boolean;
}

export type LegendItem =
  | { type: 'swatch'; label: string; stroke: string; fill: string; dashed?: boolean; italic?: boolean }
  | { type: 'line'; label: string; color: string; width?: number; dash?: number[]; opacity?: number; hollow?: boolean }
  | { type: 'ramp'; label: string; low: string; high: string; colors: string[] }
  | { type: 'heading'; label: string };

export interface Scene {
  /** Size of the drawing (positions run from 0,0). */
  width: number;
  height: number;
  background: string;
  ink: string;
  mutedInk: string;
  /** Groups outermost first, so inner boxes draw on top. */
  groups: SceneGroup[];
  nodes: SceneNode[];
  edges: SceneEdge[];
  title?: string;
  subtitle?: string;
  legend: LegendItem[];
}

/** `rgb(r, g, b)` or `#rgb`/`#rrggbb` → `#rrggbb` (Graphviz and Mermaid want hex). */
export function hexColor(c: string): string {
  const t = c.trim();
  if (/^#[0-9a-f]{6}$/i.test(t)) return t.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(t)) return `#${[1, 2, 3].map((i) => t[i]! + t[i]!).join('')}`.toLowerCase();
  const m = t.match(/rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i);
  if (!m) return '#888888';
  return `#${[m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, '0')).join('')}`;
}
