import { useEffect, useMemo, useRef, useState } from 'react';
import { hierarchy, pack, partition, treemap, treemapSquarify, type HierarchyNode, type HierarchyRectangularNode, type HierarchyCircularNode } from 'd3-hierarchy';
import { useTheme } from '@/app/theme/ThemeProvider';
import { levelColor, levelInk, mix, token } from '@/app/graph/palette';
import { LEVEL_LABEL, METRIC_INFO, METRIC_ORDER, type Thresholds } from '@/core/quality/levels';
import type { QualityReport, RowLevels } from '@/core/quality/metrics';
import { colorByLabel, pathTo, type MapKind, type MapNode, type QualityColorBy } from './qualityModel';

interface Props {
  kind: MapKind;
  /** The node the map is zoomed into (its parent chain leads to the project). */
  root: MapNode;
  colorBy: QualityColorBy;
  report: QualityReport;
  levels: Map<number, RowLevels>;
  thresholds: Thresholds;
  selectedUnit?: number;
  onSelect: (unit: number) => void;
  onZoom: (id: string) => void;
}

type RectNode = HierarchyRectangularNode<MapNode>;
type CircleNode = HierarchyCircularNode<MapNode>;
type Laid =
  | { kind: 'treemap'; nodes: RectNode[] }
  | { kind: 'sunburst'; nodes: RectNode[]; ring: number; cx: number; cy: number }
  | { kind: 'circles'; nodes: CircleNode[] };

const HEADER = 16;

/**
 * Treemap, sunburst or circle packing of module → package → class, drawn on a canvas so tens of thousands of
 * classes stay smooth. Area (or angle) is lines of code; colour is the level of the chosen metric.
 */
export function QualityMap({ kind, root, colorBy, report, levels, thresholds, selectedUnit, onSelect, onZoom }: Props) {
  const { theme } = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [focusIdx, setFocusIdx] = useState(-1);
  const [hasFocus, setHasFocus] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => setFocusIdx(-1), [root, kind]);

  const laid = useMemo<Laid | undefined>(() => {
    const { w, h } = size;
    if (w < 10 || h < 10) return undefined;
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
  }, [root, kind, size]);

  /** Children of the zoom root, in drawing order: what the arrow keys move through. */
  const keyNodes = useMemo(() => (laid ? (laid.nodes as HierarchyNode<MapNode>[]).filter((n) => n.depth === 1) : []), [laid]);
  const focused = focusIdx >= 0 ? keyNodes[focusIdx] : undefined;

  // Drawing.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !laid) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const card = token('--card');
    const fg = token('--foreground');
    const muted = token('--muted-foreground');
    const border = token('--border');
    const tint = theme === 'light' ? 0.16 : 0.28;
    const fill = (n: HierarchyNode<MapNode>) => {
      const c = levelColor(n.data.level, theme);
      if (n.data.kind === 'class') return c;
      return n.data.level === undefined ? mix(card, border, 0.5) : mix(card, c, kind === 'sunburst' ? tint * 2 : tint);
    };
    const selId = selectedUnit !== undefined ? `u:${selectedUnit}` : undefined;
    ctx.font = '11px var(--font-sans, system-ui), system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    const outline: { n: HierarchyNode<MapNode>; color: string; width: number }[] = [];
    if (laid.kind === 'treemap') {
      for (const n of laid.nodes) {
        if (n.depth === 0) continue;
        const w = n.x1 - n.x0;
        const h = n.y1 - n.y0;
        if (w < 0.5 || h < 0.5) continue;
        ctx.fillStyle = fill(n);
        roundRect(ctx, n.x0, n.y0, w, h, n.children ? 3 : 2);
        ctx.fill();
        if (n.children && w > 30) {
          ctx.fillStyle = n.data.kind === 'class' ? levelInk(n.data.level, theme) : fg;
          ctx.fillText(fit(ctx, n.data.name, w - 8), n.x0 + 4, n.y0 + HEADER / 2 + 1);
        } else if (!n.children && w > 34 && h > 14) {
          ctx.fillStyle = levelInk(n.data.level, theme);
          ctx.fillText(fit(ctx, n.data.name, w - 6), n.x0 + 3, n.y0 + Math.min(h / 2, 9) + 1);
        }
      }
    } else if (laid.kind === 'sunburst') {
      const { cx, cy, ring } = laid;
      ctx.lineWidth = 1;
      ctx.strokeStyle = card;
      for (const n of laid.nodes) {
        if (n.depth === 0) {
          ctx.beginPath();
          ctx.arc(cx, cy, ring - 1, 0, 2 * Math.PI);
          ctx.fillStyle = mix(card, border, 0.6);
          ctx.fill();
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.fillText(fit(ctx, n.data.name, ring * 1.8), cx, cy - 6);
          ctx.fillStyle = muted;
          ctx.fillText(n.data.parent ? 'click to go up' : `${(n.value ?? 0).toLocaleString()} lines`, cx, cy + 8);
          ctx.textAlign = 'left';
          continue;
        }
        if (n.x1 - n.x0 < 0.002) continue;
        ctx.beginPath();
        ctx.arc(cx, cy, n.y1 * ring, n.x0 - Math.PI / 2, n.x1 - Math.PI / 2);
        ctx.arc(cx, cy, n.y0 * ring, n.x1 - Math.PI / 2, n.x0 - Math.PI / 2, true);
        ctx.closePath();
        ctx.fillStyle = fill(n);
        ctx.fill();
        ctx.stroke();
        const mid = (n.x0 + n.x1) / 2;
        const rMid = ((n.y0 + n.y1) / 2) * ring;
        const len = (n.x1 - n.x0) * rMid;
        if (len > 14 && ring > 28) {
          ctx.save();
          ctx.translate(cx + Math.sin(mid) * rMid, cy - Math.cos(mid) * rMid);
          const flip = mid > Math.PI;
          ctx.rotate(mid - Math.PI / 2 + (flip ? Math.PI : 0));
          ctx.textAlign = 'center';
          ctx.fillStyle = n.data.kind === 'class' ? levelInk(n.data.level, theme) : fg;
          ctx.fillText(fit(ctx, n.data.name, ring - 6), 0, 0);
          ctx.restore();
        }
      }
    } else {
      for (const n of laid.nodes) {
        if (n.r < 0.6) continue;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, 2 * Math.PI);
        ctx.fillStyle = n.depth === 0 ? mix(card, border, 0.25) : fill(n);
        ctx.fill();
        if (n.children && n.depth > 0) {
          ctx.lineWidth = 1;
          ctx.strokeStyle = mix(border, levelColor(n.data.level, theme), n.data.level === undefined ? 0 : 0.5);
          ctx.stroke();
        }
      }
      ctx.textAlign = 'center';
      for (const n of laid.nodes) {
        if (n.depth === 0) continue;
        if (!n.children && n.r > 16) {
          ctx.fillStyle = levelInk(n.data.level, theme);
          ctx.fillText(fit(ctx, n.data.name, n.r * 1.8), n.x, n.y);
        } else if (n.children && n.r > 44 && n.data.kind !== 'class') {
          ctx.fillStyle = fg;
          ctx.fillText(fit(ctx, n.data.name, n.r * 1.4), n.x, n.y - n.r + 10);
        }
      }
      ctx.textAlign = 'left';
    }

    // Selection, hover and keyboard focus on top.
    for (const n of laid.nodes as HierarchyNode<MapNode>[]) {
      if (n.data.id === selId) outline.push({ n, color: fg, width: 2.5 });
      else if (hover && n.data.id === hover.id) outline.push({ n, color: fg, width: 1.5 });
    }
    if (focused && hasFocus) outline.push({ n: focused, color: token('--ring'), width: 3 });
    for (const o of outline) {
      ctx.lineWidth = o.width;
      ctx.strokeStyle = o.color;
      ctx.beginPath();
      shape(ctx, laid, o.n);
      ctx.stroke();
    }
  }, [laid, theme, size, selectedUnit, hover, focused, hasFocus]);

  const hit = (x: number, y: number): HierarchyNode<MapNode> | undefined => {
    if (!laid) return undefined;
    let best: HierarchyNode<MapNode> | undefined;
    if (laid.kind === 'treemap') {
      for (const n of laid.nodes) if (n.depth > 0 && x >= n.x0 && x <= n.x1 && y >= n.y0 && y <= n.y1 && (!best || n.depth > best.depth)) best = n;
    } else if (laid.kind === 'sunburst') {
      const dx = x - laid.cx;
      const dy = y - laid.cy;
      const r = Math.hypot(dx, dy) / laid.ring;
      let a = Math.atan2(dx, -dy);
      if (a < 0) a += 2 * Math.PI;
      for (const n of laid.nodes) if (r >= n.y0 && r < n.y1 && (n.depth === 0 || (a >= n.x0 && a < n.x1))) best = n;
    } else {
      for (const n of laid.nodes) if (n.depth > 0 && Math.hypot(x - n.x, y - n.y) <= n.r && (!best || n.depth > best.depth)) best = n;
    }
    return best;
  };

  const activate = (n: HierarchyNode<MapNode> | undefined) => {
    if (!n) return;
    if (n.depth === 0) {
      // The sunburst centre: one level up.
      if (root.parent) onZoom(root.parent.id);
      return;
    }
    if (n.data.unit !== undefined) onSelect(n.data.unit);
    // Zoom into modules and packages; a class (even one with nested classes) is only selected.
    if (n.children && n.data.kind !== 'class') onZoom(n.data.id);
  };

  const local = (e: React.MouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const hoverNode = hover && laid ? (laid.nodes as HierarchyNode<MapNode>[]).find((n) => n.data.id === hover.id) : undefined;
  const probe = useMemo(() => {
    // Centre of the biggest class shown, for tests and for screen-reader users' "first item".
    if (!laid) return '';
    const cls = (laid.nodes as HierarchyNode<MapNode>[]).filter((n) => n.data.kind === 'class' && n.depth > 0).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
    if (!cls) return '';
    const p = centre(laid, cls);
    return `${Math.round(p.x)},${Math.round(p.y)}`;
  }, [laid]);
  const container = useMemo(() => {
    if (!laid) return '';
    const c = (laid.nodes as HierarchyNode<MapNode>[]).find((n) => n.depth === 1 && n.children);
    if (!c) return '';
    const p = laid.kind === 'treemap' ? { x: (c as RectNode).x0 + 6, y: (c as RectNode).y0 + 6 } : centre(laid, c);
    return `${Math.round(p.x)},${Math.round(p.y)}`;
  }, [laid]);

  return (
    <div
      ref={box}
      className="relative size-full min-h-0"
      data-testid="quality-map"
      data-kind={kind}
      data-root={root.id}
      data-nodes={laid ? laid.nodes.length - 1 : 0}
      data-probe={probe}
      data-container={container}
    >
      <canvas
        ref={canvas}
        className="absolute inset-0 size-full cursor-pointer outline-none"
        tabIndex={0}
        role="img"
        aria-label={`${kind === 'treemap' ? 'Treemap' : kind === 'sunburst' ? 'Sunburst' : 'Circle packing'} of ${root.name}, ${keyNodes.length} parts, coloured by ${colorByLabel(colorBy)}. Arrow keys move between parts, Enter opens one, Backspace goes up.`}
        onMouseMove={(e) => {
          const p = local(e);
          const n = hit(p.x, p.y);
          setHover(n ? { id: n.data.id, x: p.x, y: p.y } : null);
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const p = local(e);
          activate(hit(p.x, p.y));
        }}
        onFocus={() => setHasFocus(true)}
        onBlur={() => setHasFocus(false)}
        onKeyDown={(e) => {
          if (!keyNodes.length) return;
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            setFocusIdx((i) => (i + 1) % keyNodes.length);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            setFocusIdx((i) => (i <= 0 ? keyNodes.length - 1 : i - 1));
          } else if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            activate(focused ?? keyNodes[0]);
          } else if (e.key === 'Backspace') {
            e.preventDefault();
            if (root.parent) onZoom(root.parent.id);
          }
        }}
      />
      <div className="sr-only" aria-live="polite">
        {focused ? `${focused.data.name}: ${(focused.value ?? 0).toLocaleString()} lines, ${focused.data.level === undefined ? 'not measured' : LEVEL_LABEL[focused.data.level]}` : ''}
      </div>
      {hover && hoverNode && hoverNode.depth > 0 && (
        <Tooltip node={hoverNode} x={hover.x} y={hover.y} w={size.w} h={size.h} colorBy={colorBy} report={report} levels={levels} thresholds={thresholds} />
      )}
    </div>
  );
}

function Tooltip({ node, x, y, w, h, colorBy, report, levels, thresholds }: { node: HierarchyNode<MapNode>; x: number; y: number; w: number; h: number; colorBy: QualityColorBy; report: QualityReport; levels: Map<number, RowLevels>; thresholds: Thresholds }) {
  const { theme } = useTheme();
  const row = node.data.unit !== undefined ? report.byUnit.get(node.data.unit) : undefined;
  const lv = node.data.unit !== undefined ? levels.get(node.data.unit) : undefined;
  const width = 248;
  const left = Math.min(Math.max(4, x + 14), Math.max(4, w - width - 4));
  const top = row ? Math.max(4, Math.min(y + 14, h - 290)) : Math.min(y + 14, h - 70);
  const where = pathTo(node.data).slice(1, -1).map((n) => n.name).join(' › ');
  return (
    <div className="pointer-events-none absolute z-10 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md" style={{ left, top, width }} data-testid="quality-tooltip">
      <div className="truncate font-mono font-medium">{row ? row.u.name : node.data.name}</div>
      {where && <div className="truncate text-[11px] text-muted-foreground">{where}</div>}
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-muted-foreground">{(node.value ?? 0).toLocaleString()} lines</span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-2.5 rounded-[2px]" style={{ background: levelColor(node.data.level, theme) }} />
          {colorByLabel(colorBy)}: {node.data.level === undefined ? 'n/a' : LEVEL_LABEL[node.data.level]}
          {node.data.kind !== 'class' && node.data.level !== undefined ? ' (by lines)' : ''}
        </span>
      </div>
      {row && lv && (
        <div className="mt-2 space-y-0.5">
          {METRIC_ORDER.map((k) => {
            const v = row.m[k];
            const l = lv.metric[k];
            const max = thresholds[k][3];
            return (
              <div key={k} className="flex items-center gap-1.5">
                <span className="w-12 shrink-0 text-[10px] text-muted-foreground">{METRIC_INFO[k].short}</span>
                <span className="h-1.5 flex-1 rounded-full bg-muted">
                  {v !== undefined && <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(3, (v / max) * 100))}%`, background: levelColor(l, theme) }} />}
                </span>
                <span className="w-9 shrink-0 text-right font-mono text-[10px] tabular-nums">{v === undefined ? '–' : k === 'dit' && row.ditExt ? `≥${v}` : v}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
}

function shape(ctx: CanvasRenderingContext2D, laid: Laid, n: HierarchyNode<MapNode>) {
  if (laid.kind === 'treemap') {
    const r = n as RectNode;
    ctx.roundRect(r.x0 + 1, r.y0 + 1, Math.max(0, r.x1 - r.x0 - 2), Math.max(0, r.y1 - r.y0 - 2), 2);
  } else if (laid.kind === 'sunburst') {
    const r = n as RectNode;
    if (r.depth === 0) {
      ctx.arc(laid.cx, laid.cy, laid.ring - 1, 0, 2 * Math.PI);
      return;
    }
    ctx.arc(laid.cx, laid.cy, r.y1 * laid.ring - 1, r.x0 - Math.PI / 2, r.x1 - Math.PI / 2);
    ctx.arc(laid.cx, laid.cy, r.y0 * laid.ring + 1, r.x1 - Math.PI / 2, r.x0 - Math.PI / 2, true);
    ctx.closePath();
  } else {
    const c = n as CircleNode;
    ctx.arc(c.x, c.y, Math.max(0, c.r - 1), 0, 2 * Math.PI);
  }
}

function centre(laid: Laid, n: HierarchyNode<MapNode>): { x: number; y: number } {
  if (laid.kind === 'treemap') {
    const r = n as RectNode;
    return { x: (r.x0 + r.x1) / 2, y: r.children ? r.y0 + 6 : (r.y0 + r.y1) / 2 };
  }
  if (laid.kind === 'sunburst') {
    const r = n as RectNode;
    const a = (r.x0 + r.x1) / 2;
    const rad = ((r.y0 + r.y1) / 2) * laid.ring;
    return { x: laid.cx + Math.sin(a) * rad, y: laid.cy - Math.cos(a) * rad };
  }
  const c = n as CircleNode;
  return { x: c.x, y: c.children ? c.y - c.r + 6 : c.y };
}

/** Shortens `text` with an ellipsis to fit `max` pixels. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (max <= 8) return '';
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo ? text.slice(0, lo) + '…' : '';
}
