import type { HierarchyNode } from 'd3-hierarchy';
import type { LegendItem } from '@/core/export/scene';
import { approxTextWidth, num, svgDocument, xml } from '@/core/export/svg';
import { LEVEL_LABEL, LEVELS } from '@/core/quality/levels';
import { LIGHT_TOKENS, levelColor, levelInk, mix } from '@/app/graph/palette';
import { HEADER, layoutMap } from '@/app/quality/mapLayout';
import { colorByLabel, type MapKind, type MapNode, type QualityColorBy } from '@/app/quality/qualityModel';

const T = LIGHT_TOKENS;
const THEME = 'light';
const FONT = 11;

/** Image sizes for each map type (the map fills its box, so the size is fixed). */
export const MAP_SIZE: Record<MapKind, { w: number; h: number }> = {
  treemap: { w: 1600, h: 1000 },
  sunburst: { w: 1200, h: 1200 },
  circles: { w: 1200, h: 1200 },
};

/** Shortens text with an ellipsis to fit `max` pixels (estimated widths). */
function fit(text: string, max: number): string {
  if (max <= 8) return '';
  if (approxTextWidth(text, FONT) <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (approxTextWidth(text.slice(0, mid) + '…', FONT) <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo ? text.slice(0, lo) + '…' : '';
}

const label = (x: number, y: number, text: string, fill: string, extra = '') =>
  text ? `<text x="${num(x)}" y="${num(y)}" font-size="${FONT}" fill="${fill}" dominant-baseline="central"${extra}>${xml(text)}</text>` : '';

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  // Angles run clockwise from 12 o'clock, as on the canvas.
  const p = (r: number, a: number) => `${num(cx + Math.sin(a) * r)} ${num(cy - Math.cos(a) * r)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  if (a1 - a0 >= 2 * Math.PI - 1e-6) {
    // A full ring: two half arcs each way.
    const am = a0 + Math.PI;
    return `M${p(r1, a0)} A${num(r1)} ${num(r1)} 0 1 1 ${p(r1, am)} A${num(r1)} ${num(r1)} 0 1 1 ${p(r1, a0)} M${p(r0, a0)} A${num(r0)} ${num(r0)} 0 1 0 ${p(r0, am)} A${num(r0)} ${num(r0)} 0 1 0 ${p(r0, a0)} Z`;
  }
  return `M${p(r1, a0)} A${num(r1)} ${num(r1)} 0 ${large} 1 ${p(r1, a1)} L${p(r0, a1)} A${num(r0)} ${num(r0)} 0 ${large} 0 ${p(r0, a0)} Z`;
}

/** The Quality map (treemap, sunburst or circles) of `root` as an SVG document, in light colours, with a legend. */
export function mapToSvg(root: MapNode, kind: MapKind, colorBy: QualityColorBy, title: string, subtitle: string): string {
  const { w, h } = MAP_SIZE[kind];
  const laid = layoutMap(root, kind, w, h);
  const card = T['--card'];
  const fg = T['--foreground'];
  const muted = T['--muted-foreground'];
  const border = T['--border'];
  const tint = 0.16;
  const fill = (n: HierarchyNode<MapNode>) => {
    const c = levelColor(n.data.level, THEME);
    if (n.data.kind === 'class') return c;
    return n.data.level === undefined ? mix(card, border, 0.5) : mix(card, c, kind === 'sunburst' ? tint * 2 : tint);
  };
  const out: string[] = [];
  if (laid.kind === 'treemap') {
    for (const n of laid.nodes) {
      if (n.depth === 0) continue;
      const nw = n.x1 - n.x0;
      const nh = n.y1 - n.y0;
      if (nw < 0.5 || nh < 0.5) continue;
      out.push(`<rect x="${num(n.x0)}" y="${num(n.y0)}" width="${num(nw)}" height="${num(nh)}" rx="${n.children ? 3 : 2}" fill="${fill(n)}"/>`);
      if (n.children && nw > 30 && nh > HEADER + 2) out.push(label(n.x0 + 4, n.y0 + HEADER / 2 + 1, fit(n.data.name, nw - 8), n.data.kind === 'class' ? levelInk(n.data.level, THEME) : fg));
      else if (!n.children && nw > 34 && nh > 14) out.push(label(n.x0 + 3, n.y0 + Math.min(nh / 2, 9) + 1, fit(n.data.name, nw - 6), levelInk(n.data.level, THEME)));
    }
  } else if (laid.kind === 'sunburst') {
    const { cx, cy, ring } = laid;
    for (const n of laid.nodes) {
      if (n.depth === 0) {
        out.push(`<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(ring - 1)}" fill="${mix(card, border, 0.6)}"/>`);
        out.push(label(cx, cy - 6, fit(n.data.name, ring * 1.8), fg, ' text-anchor="middle"'));
        out.push(label(cx, cy + 8, `${(n.value ?? 0).toLocaleString('en-US')} lines`, muted, ' text-anchor="middle"'));
        continue;
      }
      if (n.x1 - n.x0 < 0.002) continue;
      out.push(`<path d="${arcPath(cx, cy, n.y0 * ring, n.y1 * ring, n.x0, n.x1)}" fill="${fill(n)}" fill-rule="evenodd" stroke="${card}" stroke-width="1"/>`);
      const mid = (n.x0 + n.x1) / 2;
      const rMid = ((n.y0 + n.y1) / 2) * ring;
      const len = (n.x1 - n.x0) * rMid;
      if (len > 14 && ring > 28) {
        const flip = mid > Math.PI;
        const deg = ((mid - Math.PI / 2 + (flip ? Math.PI : 0)) * 180) / Math.PI;
        const x = cx + Math.sin(mid) * rMid;
        const y = cy - Math.cos(mid) * rMid;
        const t = fit(n.data.name, ring - 6);
        if (t) out.push(`<text transform="translate(${num(x)} ${num(y)}) rotate(${num(deg)})" font-size="${FONT}" fill="${n.data.kind === 'class' ? levelInk(n.data.level, THEME) : fg}" text-anchor="middle" dominant-baseline="central">${xml(t)}</text>`);
      }
    }
  } else {
    for (const n of laid.nodes) {
      if (n.r < 0.6) continue;
      const stroke = n.children && n.depth > 0 ? ` stroke="${mix(border, levelColor(n.data.level, THEME), n.data.level === undefined ? 0 : 0.5)}" stroke-width="1"` : '';
      out.push(`<circle cx="${num(n.x)}" cy="${num(n.y)}" r="${num(n.r)}" fill="${n.depth === 0 ? mix(card, border, 0.25) : fill(n)}"${stroke}/>`);
    }
    for (const n of laid.nodes) {
      if (n.depth === 0) continue;
      if (!n.children && n.r > 16) out.push(label(n.x, n.y, fit(n.data.name, n.r * 1.8), levelInk(n.data.level, THEME), ' text-anchor="middle"'));
      else if (n.children && n.r > 44 && n.data.kind !== 'class') out.push(label(n.x, n.y - n.r + 10, fit(n.data.name, n.r * 1.4), fg, ' text-anchor="middle"'));
    }
  }
  const legend: LegendItem[] = [
    { type: 'heading', label: `Colour: ${colorByLabel(colorBy)} level · area: lines of code` },
    ...LEVELS.map((l): LegendItem => ({ type: 'swatch', label: LEVEL_LABEL[l], stroke: levelColor(l, THEME), fill: levelColor(l, THEME) })),
    { type: 'swatch', label: 'No value', stroke: levelColor(undefined, THEME), fill: levelColor(undefined, THEME) },
    { type: 'heading', label: 'Modules and packages are tinted by the line-weighted level of their classes.' },
  ];
  return svgDocument({ width: w, height: h, background: T['--background'], ink: fg, mutedInk: muted, title, subtitle, legend, body: out.join('\n') });
}
