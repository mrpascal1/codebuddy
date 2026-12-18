import { hexColor } from './scene';

/** A graph for the text formats: no positions, colours already resolved. */
export interface TextGraph {
  title: string;
  /** Lines written as comments at the top (filter, level, focus…). */
  notes: string[];
  direction: 'DOWN' | 'RIGHT';
  groups: { id: string; label: string; parent?: string; stroke?: string }[];
  nodes: { id: string; label: string; parent?: string; stroke: string; fill: string; dashed?: boolean; italic?: boolean }[];
  edges: { id: string; source: string; target: string; style: 'solid' | 'dashed' | 'dotted'; hollow?: boolean; label?: string; color?: string; width?: number }[];
}

/** Groups with no node inside them (directly or through inner groups) are left out, as on the canvas. */
function usedGroups(g: TextGraph): Set<string> {
  const parent = new Map(g.groups.map((x) => [x.id, x.parent]));
  const used = new Set<string>();
  for (const n of g.nodes) for (let p = n.parent; p && parent.has(p) && !used.has(p); p = parent.get(p)) used.add(p);
  return used;
}

/** Children of each group (and of the top level, key ''), in input order. */
function tree(g: TextGraph) {
  const used = usedGroups(g);
  const known = new Set(g.groups.map((x) => x.id));
  const groupsIn = new Map<string, TextGraph['groups']>();
  const nodesIn = new Map<string, TextGraph['nodes']>();
  for (const x of g.groups) {
    if (!used.has(x.id)) continue;
    const k = x.parent && used.has(x.parent) ? x.parent : '';
    groupsIn.set(k, [...(groupsIn.get(k) ?? []), x]);
  }
  for (const n of g.nodes) {
    const k = n.parent && known.has(n.parent) && used.has(n.parent) ? n.parent : '';
    const list = nodesIn.get(k) ?? [];
    list.push(n);
    nodesIn.set(k, list);
  }
  return { groupsIn, nodesIn };
}

// ---------------------------------------------------------------- Mermaid

/** Mermaid label text: quotes and markup characters become entity codes. */
export function mermaidText(s: string): string {
  return s.replace(/[#"<>&]/g, (c) => ({ '#': '#35;', '"': '#quot;', '<': '#lt;', '>': '#gt;', '&': '#amp;' })[c]!).replace(/[\r\n]+/g, ' ');
}

/** Mermaid's renderer refuses diagrams past these sizes by default in older versions; newer ones allow more. */
export const MERMAID_LIMITS = { edges: 500, chars: 50_000 };

export function toMermaid(g: TextGraph): string {
  const { groupsIn, nodesIn } = tree(g);
  const nid = new Map(g.nodes.map((n, i) => [n.id, `n${i + 1}`]));
  const gid = new Map(g.groups.map((x, i) => [x.id, `g${i + 1}`]));
  const out: string[] = [];
  out.push(`%% ${g.title.replace(/[\r\n]+/g, ' ')}`);
  for (const n of g.notes) out.push(`%% ${n.replace(/[\r\n]+/g, ' ')}`);
  out.push(`flowchart ${g.direction === 'RIGHT' ? 'LR' : 'TD'}`);
  const walk = (key: string, indent: string) => {
    for (const x of groupsIn.get(key) ?? []) {
      out.push(`${indent}subgraph ${gid.get(x.id)}["${mermaidText(x.label)}"]`);
      walk(x.id, indent + '  ');
      out.push(`${indent}end`);
    }
    for (const n of nodesIn.get(key) ?? []) out.push(`${indent}${nid.get(n.id)}["${mermaidText(n.label)}"]`);
  };
  walk('', '  ');
  const linkStyles: string[] = [];
  let i = 0;
  for (const e of g.edges) {
    const a = nid.get(e.source);
    const b = nid.get(e.target);
    if (!a || !b) continue;
    const arrow = e.style === 'solid' ? '-->' : '-.->';
    out.push(`  ${a} ${arrow}${e.label ? `|"${mermaidText(e.label)}"|` : ''} ${b}`);
    if (e.color || e.width) {
      const parts = [e.color ? `stroke:${hexColor(e.color)}` : '', e.width ? `stroke-width:${Math.round(e.width * 10) / 10}px` : ''].filter(Boolean);
      linkStyles.push(`  linkStyle ${i} ${parts.join(',')}`);
    }
    i++;
  }
  // One class per distinct look, so colours survive in renderers that honour classDef.
  const looks = new Map<string, string[]>();
  for (const n of g.nodes) {
    const key = `${hexColor(n.fill)}|${hexColor(n.stroke)}|${n.dashed ? 1 : 0}|${n.italic ? 1 : 0}`;
    looks.set(key, [...(looks.get(key) ?? []), nid.get(n.id)!]);
  }
  let k = 0;
  for (const [key, ids] of looks) {
    const [fill, stroke, dashed, italic] = key.split('|');
    const name = `k${k++}`;
    out.push(`  classDef ${name} fill:${fill},stroke:${stroke},stroke-width:1.5px${dashed === '1' ? ',stroke-dasharray:5 3' : ''}${italic === '1' ? ',font-style:italic' : ''}`);
    out.push(`  class ${ids.join(',')} ${name}`);
  }
  out.push(...linkStyles);
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- DOT

/** A double-quoted DOT string. */
export function dotString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`;
}

export function toDot(g: TextGraph): string {
  const { groupsIn, nodesIn } = tree(g);
  const nid = new Map(g.nodes.map((n, i) => [n.id, `n${i + 1}`]));
  const out: string[] = [];
  out.push(`// ${g.title.replace(/[\r\n]+/g, ' ')}`);
  for (const n of g.notes) out.push(`// ${n.replace(/[\r\n]+/g, ' ')}`);
  out.push(`digraph ${dotString(g.title)} {`);
  out.push(`  graph [rankdir=${g.direction === 'RIGHT' ? 'LR' : 'TB'}, fontname="Helvetica", fontsize=11, nodesep=0.3, ranksep=0.6];`);
  out.push('  node [shape=box, style="rounded,filled", fontname="Helvetica", fontsize=11, penwidth=1.5];');
  out.push('  edge [arrowsize=0.7];');
  let c = 0;
  const walk = (key: string, indent: string) => {
    for (const x of groupsIn.get(key) ?? []) {
      out.push(`${indent}subgraph cluster_${++c} {`);
      out.push(`${indent}  label=${dotString(x.label)}; style="dashed,rounded"; color=${dotString(hexColor(x.stroke ?? '#d4d4d4'))}; fontcolor="#737373";`);
      walk(x.id, indent + '  ');
      out.push(`${indent}}`);
    }
    for (const n of nodesIn.get(key) ?? []) {
      const style = ['rounded', 'filled', ...(n.dashed ? ['dashed'] : [])].join(',');
      out.push(`${indent}${nid.get(n.id)} [label=${dotString(n.label)}, fillcolor=${dotString(hexColor(n.fill))}, color=${dotString(hexColor(n.stroke))}${n.dashed ? `, style=${dotString(style)}` : ''}${n.italic ? ', fontname="Helvetica-Oblique"' : ''}];`);
    }
  };
  walk('', '  ');
  for (const e of g.edges) {
    const a = nid.get(e.source);
    const b = nid.get(e.target);
    if (!a || !b) continue;
    const attrs: string[] = [];
    if (e.style !== 'solid') attrs.push(`style=${e.style}`);
    if (e.hollow) attrs.push('arrowhead=empty');
    if (e.color) attrs.push(`color=${dotString(hexColor(e.color))}`);
    if (e.width) attrs.push(`penwidth=${Math.round(e.width * 10) / 10}`);
    if (e.label) attrs.push(`tooltip=${dotString(e.label)}`);
    out.push(`  ${a} -> ${b}${attrs.length ? ` [${attrs.join(', ')}]` : ''};`);
  }
  out.push('}');
  return out.join('\n') + '\n';
}
