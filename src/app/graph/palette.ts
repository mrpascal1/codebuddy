import type { ModuleKind } from '@/core/model';

/**
 * Module-kind colors: the first six slots of the validated reference categorical palette, in fixed order
 * (checked with the data-viz validator in both modes: CVD ΔE ≥ 11.8 light / 10.1 dark between neighbours).
 * Light-mode slots 2–5 sit under 3:1 contrast, so every node carries a text label and the legend names each kind.
 */
const SLOTS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'],
};

export const KIND_ORDER: ModuleKind[] = ['app', 'android-library', 'kmp', 'jvm', 'dynamic-feature', 'android-test'];

export const KIND_LABEL: Record<ModuleKind, string> = {
  app: 'Android app',
  'android-library': 'Android library',
  kmp: 'Kotlin Multiplatform',
  jvm: 'JVM library',
  'dynamic-feature': 'Dynamic feature',
  'android-test': 'Android test',
  root: 'Root project',
  unknown: 'Other',
};

/** Slot `i` (0–5) of the categorical palette, or neutral grey outside it. */
export function slotColor(i: number, theme: 'light' | 'dark'): string {
  return SLOTS[theme][i] ?? (theme === 'light' ? '#8a8a8a' : '#7a7a7a');
}

export function kindColor(kind: ModuleKind, theme: 'light' | 'dark'): string {
  const i = KIND_ORDER.indexOf(kind);
  return i === -1 ? (theme === 'light' ? '#8a8a8a' : '#7a7a7a') : SLOTS[theme][i]!;
}

/** Outgoing / incoming highlight colors for a selected module (slots 1 and 2). */
export function highlightColors(theme: 'light' | 'dark') {
  return { out: SLOTS[theme][0]!, in: SLOTS[theme][1]! };
}

let probe: CanvasRenderingContext2D | null = null;

/** Resolves any CSS color (including oklch() theme tokens) to `rgb(r, g, b)`, which Cytoscape understands. */
export function cssColor(value: string): string {
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!probe) return value;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Light-theme tokens as sRGB hex, for exports, which are always light whatever the app shows. They must match
 * `:root` in styles.css (a unit test converts those oklch values and compares).
 */
export const LIGHT_TOKENS = {
  '--background': '#ffffff',
  '--foreground': '#0a0a0a',
  '--card': '#ffffff',
  '--muted-foreground': '#696969',
  '--border': '#e5e5e5',
  '--destructive': '#e7000b',
} as const;
export type TokenName = keyof typeof LIGHT_TOKENS;

/** A theme token for the given theme: the fixed light values for 'light', else the document's current value. */
export function themeToken(name: TokenName, theme: 'light' | 'dark'): string {
  return theme === 'light' ? LIGHT_TOKENS[name] : token(name);
}

/** Reads a theme token such as `--foreground` from the document. */
export function token(name: string): string {
  return cssColor(getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888');
}

/** Mixes two `#rrggbb` / `rgb()` colors; `t` = share of `b`. */
export function mix(a: string, b: string, t: number): string {
  const pa = parse(a);
  const pb = parse(b);
  const c = pa.map((v, i) => Math.round(v * (1 - t) + pb[i]! * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function parse(c: string): number[] {
  if (c.startsWith('#')) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return (c.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number);
}

/**
 * Ordinal blue ramp for colouring modules by a metric, low to high (checked with the data-viz validator in `--ordinal`
 * mode: one hue, monotone lightness, the step nearest the surface clears 2:1). Dark mode runs from dark to light so
 * "more" always reads as "stronger" against the surface.
 */
const RAMP = {
  light: ['#84b9f3', '#519ced', '#257de0', '#1b64be', '#0f4a96'],
  dark: ['#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7'],
};

export const RAMP_STEPS = 5;

export function rampColor(step: number, theme: 'light' | 'dark'): string {
  return RAMP[theme][Math.max(0, Math.min(RAMP_STEPS - 1, step))]!;
}

/**
 * Class-quality levels, low → very high: green, dark green, yellow, orange, red (CodeMR's order). Checked with the
 * data-viz validator per mode (light on white: CVD ΔE ≥ 11.0, normal ≥ 17.9; dark on #262626: CVD ≥ 8.1, normal
 * ≥ 15.5). Low and medium-high sit under 3:1 on white, so the level is always written next to the colour too.
 * Light low-medium is #1b7f37 (was #1f8a3c, 4.4:1 under the badge's white text; now 5.1:1, same validator results).
 */
const LEVEL_COLORS = {
  light: ['#7cc77a', '#1b7f37', '#d9b000', '#e8641c', '#a8192f'],
  dark: ['#5cb562', '#2a7e40', '#bf9800', '#d4581d', '#b0285e'],
};

export function levelColor(level: number | undefined, theme: 'light' | 'dark'): string {
  if (level === undefined) return theme === 'light' ? '#c4c4c4' : '#555555';
  return LEVEL_COLORS[theme][Math.max(0, Math.min(4, level))]!;
}

/** Text colour that reads on a level fill. */
export function levelInk(level: number | undefined, theme: 'light' | 'dark'): string {
  // Dark ink on the light green and the yellow, white on the rest (both themes).
  if (level === undefined) return theme === 'light' ? '#1a1a1a' : '#f0f0f0';
  return level === 0 || level === 2 ? '#0b0b0b' : '#ffffff';
}
