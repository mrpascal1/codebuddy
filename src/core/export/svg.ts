import type { LegendItem, Scene, SceneEdge, SceneNode } from './scene';

/** Fonts every system has; exports never point at web fonts. */
export const FONT_STACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const MARGIN = 24;
const LEGEND_FONT = 11;

/** Escapes text for SVG/HTML content and attribute values. */
export function xml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export const num = (v: number) => (Math.round(v * 100) / 100).toString();

/** Rough text width for layout of the legend and titles (exact widths don't matter there). */
export function approxTextWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += /[ilj.,:;|'!()[\]]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.55;
  return w * size;
}

interface Placed {
  item: LegendItem;
  x: number;
  y: number;
}

/** Lays legend items out in rows below the graph; headings start a new row. */
function layoutLegend(items: LegendItem[], maxWidth: number): { placed: Placed[]; width: number; height: number } {
  const placed: Placed[] = [];
  const rowH = 20;
  let x = 0;
  let y = 0;
  let width = 0;
  for (const item of items) {
    const w = item.type === 'heading' ? approxTextWidth(item.label, LEGEND_FONT) + 8 : item.type === 'ramp' ? 34 + approxTextWidth(`${item.label}: ${item.low}`, LEGEND_FONT) + 5 * 18 + approxTextWidth(item.high, LEGEND_FONT) + 24 : 30 + approxTextWidth(item.label, LEGEND_FONT) + 20;
    if (item.type === 'heading') {
      if (x > 0 || placed.length) y += x > 0 ? rowH + 6 : 6;
      x = 0;
      placed.push({ item, x, y });
      y += rowH;
      continue;
    }
    if (x > 0 && x + w > maxWidth) {
      x = 0;
      y += rowH;
    }
    placed.push({ item, x, y });
    x += w;
    width = Math.max(width, x);
  }
  return { placed, width, height: placed.length ? y + (x > 0 ? rowH : 0) : 0 };
}

function legendSvg(placed: Placed[], ox: number, oy: number, ink: string, muted: string): string {
  const out: string[] = [];
  for (const { item, x, y } of placed) {
    const X = ox + x;
    const Y = oy + y;
    const cy = Y + 10;
    if (item.type === 'heading') {
      out.push(`<text x="${num(X)}" y="${num(cy)}" font-size="${LEGEND_FONT}" font-weight="600" fill="${muted}" dominant-baseline="central">${xml(item.label)}</text>`);
    } else if (item.type === 'swatch') {
      out.push(
        `<rect x="${num(X + 1)}" y="${num(cy - 6)}" width="20" height="12" rx="4" fill="${item.fill}" stroke="${item.stroke}" stroke-width="1.5"${item.dashed ? ' stroke-dasharray="4 2.5"' : ''}/>`,
        `<text x="${num(X + 28)}" y="${num(cy)}" font-size="${LEGEND_FONT}" fill="${ink}" dominant-baseline="central"${item.italic ? ' font-style="italic"' : ''}>${xml(item.label)}</text>`,
      );
    } else if (item.type === 'line') {
      const w = item.width ?? 1.5;
      const dash = item.dash?.length ? ` stroke-dasharray="${item.dash.join(' ')}"` : '';
      const op = item.opacity !== undefined && item.opacity < 1 ? ` opacity="${item.opacity}"` : '';
      out.push(
        `<g${op}><line x1="${num(X + 1)}" y1="${num(cy)}" x2="${num(X + (item.hollow ? 14 : 17))}" y2="${num(cy)}" stroke="${item.color}" stroke-width="${w}"${dash}/>`,
        `<path d="${item.hollow ? `M${num(X + 14)} ${num(cy - 3.5)} L${num(X + 21)} ${num(cy)} L${num(X + 14)} ${num(cy + 3.5)} Z` : `M${num(X + 16)} ${num(cy - 3)} L${num(X + 21)} ${num(cy)} L${num(X + 16)} ${num(cy + 3)} Z`}" fill="${item.hollow ? 'none' : item.color}" stroke="${item.color}" stroke-width="1.2"/></g>`,
        `<text x="${num(X + 28)}" y="${num(cy)}" font-size="${LEGEND_FONT}" fill="${ink}" dominant-baseline="central">${xml(item.label)}</text>`,
      );
    } else {
      const head = `${item.label}: ${item.low}`;
      const hw = approxTextWidth(head, LEGEND_FONT);
      out.push(`<text x="${num(X)}" y="${num(cy)}" font-size="${LEGEND_FONT}" fill="${ink}" dominant-baseline="central">${xml(head)}</text>`);
      item.colors.forEach((c, i) => out.push(`<rect x="${num(X + hw + 6 + i * 18)}" y="${num(cy - 6)}" width="18" height="12" fill="${c}"${i === 0 ? ' rx="3"' : i === item.colors.length - 1 ? ' rx="3"' : ''}/>`));
      out.push(`<text x="${num(X + hw + 12 + item.colors.length * 18)}" y="${num(cy)}" font-size="${LEGEND_FONT}" fill="${ink}" dominant-baseline="central">${xml(item.high)}</text>`);
    }
  }
  return out.join('\n');
}

/** Where a line from the centre of `n` towards (dx, dy) leaves its box. */
function exitDistance(n: SceneNode, dx: number, dy: number): number {
  const hw = n.w / 2;
  const hh = n.h / 2;
  const tx = dx === 0 ? Infinity : hw / Math.abs(dx);
  const ty = dy === 0 ? Infinity : hh / Math.abs(dy);
  return Math.min(tx, ty);
}

function edgeSvg(e: SceneEdge, a: SceneNode, b: SceneNode, offset: number): string {
  let ax = a.x + a.w / 2;
  let ay = a.y + a.h / 2;
  let bx = b.x + b.w / 2;
  let by = b.y + b.h / 2;
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1) return '';
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  if (offset) {
    // Two links between the same pair, one each way: move each a little to its own right.
    ax += -uy * offset;
    ay += ux * offset;
    bx += -uy * offset;
    by += ux * offset;
  }
  const s = exitDistance(a, ux, uy);
  const t = exitDistance(b, ux, uy);
  if (s + t >= len) return '';
  const x1 = ax + ux * s;
  const y1 = ay + uy * s;
  const tipX = bx - ux * t;
  const tipY = by - uy * t;
  const head = (e.hollow ? 10 : 8) + e.width * 1.2;
  const half = head * (e.hollow ? 0.5 : 0.42);
  const baseX = tipX - ux * head;
  const baseY = tipY - uy * head;
  const dash = e.dash?.length ? ` stroke-dasharray="${e.dash.join(' ')}"` : '';
  const op = e.opacity !== undefined && e.opacity < 1 ? ` opacity="${e.opacity}"` : '';
  const pts = `${num(tipX)},${num(tipY)} ${num(baseX - uy * half)},${num(baseY + ux * half)} ${num(baseX + uy * half)},${num(baseY - ux * half)}`;
  return (
    `<g${op}><line x1="${num(x1)}" y1="${num(y1)}" x2="${num(baseX)}" y2="${num(baseY)}" stroke="${e.color}" stroke-width="${num(e.width)}"${dash}/>` +
    `<polygon points="${pts}" fill="${e.hollow ? 'none' : e.color}" stroke="${e.color}" stroke-width="${e.hollow ? 1.3 : 1}" stroke-linejoin="round"/></g>`
  );
}

export interface SvgFrame {
  /** Size of the drawing in `body`, whose origin is its top-left corner. */
  width: number;
  height: number;
  /** Extra room above the drawing (group labels sit above their boxes). */
  top?: number;
  background: string;
  ink: string;
  mutedInk: string;
  title?: string;
  subtitle?: string;
  legend: LegendItem[];
  body: string;
}

/** A standalone SVG document: title, the drawing, then the legend. */
export function svgDocument(f: SvgFrame): string {
  const titleH = f.title ? (f.subtitle ? 46 : 30) : 0;
  const legend = layoutLegend(f.legend, Math.max(f.width, 560));
  const titleW = f.title ? Math.max(approxTextWidth(f.title, 15), approxTextWidth(f.subtitle ?? '', 11)) : 0;
  const W = Math.ceil(Math.max(f.width, legend.width, titleW) + 2 * MARGIN);
  const gy = MARGIN + titleH + (f.top ?? 0);
  const ly = gy + f.height + (legend.height ? 28 : 0);
  const H = Math.ceil(ly + legend.height + MARGIN);
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family='${FONT_STACK}'>`,
    `<title>${xml(f.title ?? 'Graph')}</title>`,
    `<rect width="100%" height="100%" fill="${f.background}"/>`,
  ];
  if (f.title) {
    out.push(`<text x="${MARGIN}" y="${MARGIN + 12}" font-size="15" font-weight="600" fill="${f.ink}">${xml(f.title)}</text>`);
    if (f.subtitle) out.push(`<text x="${MARGIN}" y="${MARGIN + 31}" font-size="11" fill="${f.mutedInk}">${xml(f.subtitle)}</text>`);
  }
  out.push(`<g transform="translate(${MARGIN} ${num(gy)})">`, f.body, '</g>');
  if (legend.placed.length) out.push(legendSvg(legend.placed, MARGIN, ly, f.ink, f.mutedInk));
  out.push('</svg>');
  return out.join('\n');
}

/** Writes a scene as a standalone SVG document: title, graph, legend. */
export function sceneToSvg(scene: Scene): string {
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const pairs = new Set(scene.edges.map((e) => `${e.source}\u0000${e.target}`));
  const out: string[] = ['<g class="groups">'];
  for (const g of scene.groups) {
    out.push(
      `<rect x="${num(g.x)}" y="${num(g.y)}" width="${num(g.w)}" height="${num(g.h)}" rx="8" fill="${g.fill}" stroke="${g.stroke}" stroke-width="1" stroke-dasharray="5 3"/>`,
      `<text x="${num(g.x + g.w / 2)}" y="${num(g.y - 5)}" font-size="11" font-weight="600" fill="${g.ink}" text-anchor="middle">${xml(g.label)}</text>`,
    );
  }
  out.push('</g>', '<g class="edges">');
  for (const e of scene.edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b || a === b) continue;
    const both = pairs.has(`${e.target}\u0000${e.source}`);
    out.push(edgeSvg(e, a, b, both ? 3.5 : 0));
  }
  out.push('</g>', '<g class="nodes">');
  for (const n of scene.nodes) {
    out.push(
      `<rect x="${num(n.x)}" y="${num(n.y)}" width="${num(n.w)}" height="${num(n.h)}" rx="7" fill="${n.fill}" stroke="${n.stroke}" stroke-width="1.5"${n.dashed ? ' stroke-dasharray="5 3"' : ''}/>`,
      `<text x="${num(n.x + n.w / 2)}" y="${num(n.y + n.h / 2)}" font-size="12" font-weight="500" fill="${n.ink}" text-anchor="middle" dominant-baseline="central"${n.italic ? ' font-style="italic"' : ''}>${xml(n.label)}</text>`,
    );
  }
  out.push('</g>');
  return svgDocument({ ...scene, top: 14, body: out.join('\n') });
}
