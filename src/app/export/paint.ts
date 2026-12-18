import type { CodeGraphView } from '@/core/graph/codeGraph';
import type { DiGraphView, DiLevel, BindingCategory } from '@/core/graph/diGraph';
import type { ModuleGraphView } from '@/core/graph/moduleGraph';
import type { ContainerKind } from '@/core/di/model';
import type { ModuleKind, ProjectModel } from '@/core/model';
import type { LegendItem, Scene, SceneEdge } from '@/core/export/scene';
import type { TextGraph } from '@/core/export/graphText';
import type { DrawGraph } from '@/app/graph/GraphCanvas';
import type { GraphLayout, LayoutOptions } from '@/app/graph/layout';
import { KIND_LABEL, KIND_ORDER, LIGHT_TOKENS, RAMP_STEPS, kindColor, mix, rampColor } from '@/app/graph/palette';
import { CATEGORY_LABEL, CATEGORY_ORDER, CONTAINER_LABEL, CONTAINER_ORDER, diColor } from '@/app/di/diStyle';
import type { MetricLegend } from '@/app/workspace/GraphLegend';

/** Exports are always drawn in the light theme. */
const THEME = 'light';
const T = LIGHT_TOKENS;
const EDGE_INK = mix(T['--muted-foreground'], T['--background'], 0.25);
const GROUP_FILL = mix(T['--card'], T['--foreground'], 0.03);

/** Everything needed to draw one graph view the way the canvas does. */
export interface GraphExportInput {
  graph: DrawGraph;
  colorOf: (key: string, theme: 'light' | 'dark') => string;
  colorKeys?: ReadonlyMap<string, string>;
  /** Edge ids drawn as part of a cycle. */
  marked?: ReadonlySet<string>;
  layout: LayoutOptions;
  legend: LegendItem[];
}

function nodeLook(input: GraphExportInput, n: DrawGraph['nodes'][number]) {
  const stroke = input.colorOf(input.colorKeys?.get(n.id) ?? n.colorKey, THEME);
  return { stroke, fill: n.muted ? T['--card'] : mix(T['--card'], stroke, 0.12), ink: n.muted ? T['--muted-foreground'] : T['--foreground'] };
}

/** Positions from the layout plus light-theme colours, ready for the SVG writer. */
export function paintGraph(input: GraphExportInput, laid: GraphLayout, title: string, subtitle: string): Scene {
  const { graph } = input;
  const groups = laid.usedGroups.flatMap((g) => {
    const b = laid.groups.get(g.id);
    if (!b) return [];
    return [{ id: g.id, label: g.label, ...b, stroke: g.colorKey ? input.colorOf(g.colorKey, THEME) : T['--border'], fill: GROUP_FILL, ink: T['--muted-foreground'] }];
  });
  // Draw outer boxes first: the layout lists them outermost first already.
  const nodes = graph.nodes.flatMap((n) => {
    const b = laid.nodes.get(n.id);
    if (!b) return [];
    return [{ id: n.id, label: n.label, ...b, ...nodeLook(input, n), dashed: n.abstract || n.muted, italic: n.abstract }];
  });
  const edges: SceneEdge[] = graph.edges.map((e) => {
    const width = 1.25 * (e.weight ?? 1);
    const cycle = input.marked?.has(e.id);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      color: cycle ? T['--destructive'] : EDGE_INK,
      width: cycle ? Math.max(2, width) : width,
      dash: e.inferred ? [2, 5] : e.dash === 'dashed' ? [6, 4] : e.dash === 'dotted' ? [1.5, 3] : undefined,
      opacity: e.inferred && !cycle ? 0.55 : undefined,
      hollow: e.inherits,
    };
  });
  // Cycle arrows on top.
  edges.sort((a, b) => Number(a.color === T['--destructive']) - Number(b.color === T['--destructive']));
  const pad = 2;
  return {
    width: laid.width + pad,
    height: laid.height + pad,
    background: T['--background'],
    ink: T['--foreground'],
    mutedInk: T['--muted-foreground'],
    groups,
    nodes,
    edges,
    title,
    subtitle,
    legend: input.legend,
  };
}

/** The same graph for Mermaid and DOT: groups, nodes and links with their look in words and colours. */
export function textGraph(input: GraphExportInput, title: string, notes: string[]): TextGraph {
  const { graph } = input;
  return {
    title,
    notes,
    direction: input.layout.direction,
    groups: input.layout.grouped ? graph.groups.map((g) => ({ id: g.id, label: g.label, parent: g.parent, stroke: g.colorKey ? input.colorOf(g.colorKey, THEME) : T['--border'] })) : [],
    nodes: graph.nodes.map((n) => ({ id: n.id, label: n.label, parent: input.layout.grouped ? n.parent : undefined, ...nodeLook(input, n), dashed: n.abstract || n.muted, italic: n.abstract })),
    edges: graph.edges.map((e) => {
      const cycle = input.marked?.has(e.id);
      const width = 1.25 * (e.weight ?? 1);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        style: e.inferred ? 'dashed' : (e.dash ?? 'solid'),
        hollow: e.inherits,
        label: [e.kindLabel, e.inferred ? 'inferred' : '', cycle ? 'cycle' : ''].filter(Boolean).join(', ') || undefined,
        color: cycle ? T['--destructive'] : undefined,
        width: cycle ? Math.max(2, width) : width > 1.3 ? width : undefined,
      };
    }),
  };
}

// ---------------------------------------------------------------- legends (what the on-screen legends say)

const swatch = (label: string, color: string, extra: { dashed?: boolean; italic?: boolean; hollowFill?: boolean } = {}): LegendItem => ({
  type: 'swatch',
  label,
  stroke: color,
  fill: extra.hollowFill ? T['--card'] : mix(T['--card'], color, 0.14),
  dashed: extra.dashed,
  italic: extra.italic,
});
const line = (label: string, extra: Partial<Extract<LegendItem, { type: 'line' }>> = {}): LegendItem => ({ type: 'line', label, color: EDGE_INK, ...extra });
const CYCLE: Partial<Extract<LegendItem, { type: 'line' }>> = { color: T['--destructive'], width: 2 };

function kindsPresent(kinds: Set<ModuleKind | undefined>): ModuleKind[] {
  return ([...KIND_ORDER, 'root', 'unknown'] as ModuleKind[]).filter((k) => kinds.has(k));
}

export function moduleLegend(view: ModuleGraphView, metric: MetricLegend | undefined, cycles: boolean): LegendItem[] {
  const items: LegendItem[] = [];
  if (metric) {
    items.push({ type: 'ramp', label: `Colour: ${metric.label}`, low: metric.low, high: metric.high, colors: Array.from({ length: RAMP_STEPS }, (_, i) => rampColor(i, THEME)) });
    if (metric.missing) items.push(swatch(metric.missing, kindColor('unknown', THEME), { dashed: true }));
  } else {
    items.push({ type: 'heading', label: 'Module kind' });
    for (const k of kindsPresent(new Set(view.modules.map((m) => m.kind)))) items.push(swatch(KIND_LABEL[k], kindColor(k, THEME)));
  }
  items.push(
    { type: 'heading', label: 'Dependencies' },
    line('api', { width: 2.25 }),
    line('implementation'),
    line('compileOnly, runtimeOnly, other', { dash: [6, 4] }),
    line('Tests only', { dash: [1.5, 3] }),
    line('Conditional (inferred)', { dash: [2, 5], opacity: 0.55 }),
  );
  if (cycles) items.push(line('Part of a cycle (production)', CYCLE));
  return items;
}

export function codeLegend(view: CodeGraphView, model: ProjectModel, cycles: boolean): LegendItem[] {
  const kindOf = new Map(model.modules.map((m) => [m.id, m.kind]));
  const items: LegendItem[] = [{ type: 'heading', label: 'Colour: kind of the module it is in' }];
  for (const k of kindsPresent(new Set(view.nodes.filter((n) => n.type !== 'external').map((n) => kindOf.get(n.module))))) items.push(swatch(KIND_LABEL[k], kindColor(k, THEME)));
  const gray = kindColor('unknown', THEME);
  if (view.nodes.some((n) => n.type === 'external')) items.push(swatch('Outside the project', gray, { dashed: true, hollowFill: true }));
  items.push(
    { type: 'heading', label: 'Shapes and lines' },
    swatch('Class, object, enum, file of functions', gray),
    swatch('Interface or annotation', gray, { dashed: true, italic: true }),
    line('Uses'),
    line('Extends or implements', { hollow: true }),
    line('Matched more than one class (inferred)', { dash: [2, 5], opacity: 0.55 }),
  );
  if (cycles) items.push(line('Part of a cycle (production code)', CYCLE));
  return items;
}

export function diLegend(view: DiGraphView, level: DiLevel): LegendItem[] {
  const present = new Set<string>(view.nodes.map((n) => n.category));
  const items: LegendItem[] = [{ type: 'heading', label: level === 'containers' ? 'Containers' : 'Bindings' }];
  if (level === 'containers') {
    const kinds: ContainerKind[] = [...CONTAINER_ORDER, 'component', 'subcomponent', 'unscoped'];
    for (const k of kinds) if (present.has(k)) items.push(k === 'unscoped' ? swatch(CONTAINER_LABEL[k], diColor('unscoped', THEME), { dashed: true, hollowFill: true }) : swatch(CONTAINER_LABEL[k], diColor(k, THEME)));
  } else {
    const cats: BindingCategory[] = [...CATEGORY_ORDER, 'missing', 'builtin'];
    for (const c of cats) {
      if (!present.has(c)) continue;
      if (c === 'builtin') items.push(swatch(CATEGORY_LABEL[c], diColor('unscoped', THEME), { dashed: true, hollowFill: true }));
      else items.push(swatch(CATEGORY_LABEL[c], diColor(c, THEME), { dashed: c === 'site' || c === 'missing', italic: c === 'site' || c === 'missing' }));
    }
  }
  const kinds = new Set(view.links.flatMap((l) => l.kinds));
  items.push({ type: 'heading', label: 'Lines' });
  if (kinds.has('needs')) items.push(line('Needs (arrow points at the provider)'));
  if (kinds.has('installed-in') || kinds.has('child-of')) items.push(line('Installed in / child of', { dash: [1.5, 3], hollow: true }));
  if (kinds.has('includes') || kinds.has('loads') || kinds.has('depends-on') || kinds.has('replaces')) items.push(line('Includes, loads, depends on, replaces', { dash: [1.5, 3] }));
  if (level === 'bindings') items.push(line('To a missing or built-in type', { dash: [6, 4] }));
  items.push(line('Several providers matched (inferred)', { dash: [2, 5], opacity: 0.55 }));
  return items;
}
