/**
 * Five levels per metric, CodeMR style: low, low-medium, medium-high, high, very high. Each metric has four
 * boundaries; a value at or above a boundary is one level up. The defaults are a starting point (only the cyclomatic
 * bands follow a published scale, SEI's 10 / 20 / 50) and can be edited; edits are saved in the analysis JSON.
 */

export type Level = 0 | 1 | 2 | 3 | 4;

export const LEVELS: readonly Level[] = [0, 1, 2, 3, 4];
export const LEVEL_LABEL: Record<Level, string> = { 0: 'Low', 1: 'Low-medium', 2: 'Medium-high', 3: 'High', 4: 'Very high' };

/** Metrics that have levels. */
export type LevelMetric = 'loc' | 'nom' | 'nof' | 'wmc' | 'maxCc' | 'rfc' | 'dit' | 'cbo' | 'ca' | 'noc' | 'lcom4';
export type Bounds = readonly [number, number, number, number];
export type Thresholds = Record<LevelMetric, Bounds>;

export const METRIC_ORDER: LevelMetric[] = ['loc', 'nom', 'nof', 'wmc', 'maxCc', 'rfc', 'dit', 'cbo', 'ca', 'noc', 'lcom4'];

export const METRIC_INFO: Record<LevelMetric, { label: string; short: string; help: string }> = {
  loc: { label: 'Lines of code', short: 'LOC', help: 'Non-blank, non-comment lines of the class.' },
  nom: { label: 'Methods', short: 'NOM', help: 'Declared methods and functions, static ones included. Constructors, init blocks and accessors are not counted.' },
  nof: { label: 'Fields', short: 'NOF', help: 'Fields and Kotlin properties (primary-constructor val/var included), static ones included.' },
  wmc: { label: 'Weighted methods', short: 'WMC', help: 'Sum of the cyclomatic complexity of every method, plus branches in constructors, initialisers and accessors.' },
  maxCc: { label: 'Max method complexity', short: 'Max CC', help: 'Cyclomatic complexity of the most complex method: 1 + each if, loop, catch, case / when branch, ternary, &&, || and ?:.' },
  rfc: { label: 'Response for class', short: 'RFC', help: 'Methods plus distinct other methods they call. Approximate: calls are matched by name, without type resolution.' },
  dit: { label: 'Inheritance depth', short: 'DIT', help: 'Superclasses above it. Counted inside the project; a class extending an outside class counts that one level (shown as ≥).' },
  cbo: { label: 'Coupling between objects', short: 'CBO', help: 'Distinct project classes it uses plus those that use it. Inheritance is not counted here (see DIT and NOC).' },
  ca: { label: 'Afferent coupling', short: 'Ca', help: 'Distinct project classes that use it.' },
  noc: { label: 'Children', short: 'NOC', help: 'Classes in the project that directly extend or implement it.' },
  lcom4: { label: 'Lack of cohesion', short: 'LCOM4', help: 'Groups of methods that share no field and don’t call each other. 1 is cohesive; 2 or more means the class could be split.' },
};

export const DEFAULT_THRESHOLDS: Thresholds = {
  loc: [60, 150, 300, 600],
  nom: [7, 15, 25, 40],
  nof: [5, 10, 15, 25],
  wmc: [10, 20, 35, 50],
  maxCc: [5, 10, 20, 50],
  rfc: [20, 40, 70, 100],
  dit: [2, 3, 4, 6],
  cbo: [5, 10, 15, 25],
  ca: [5, 10, 20, 40],
  noc: [2, 5, 10, 20],
  lcom4: [2, 3, 4, 5],
};

/** Quality attributes; `cohesion` is levelled as lack of cohesion (high = bad), like every other level. */
export type Attribute = 'coupling' | 'complexity' | 'cohesion' | 'size';
export const ATTRIBUTE_ORDER: Attribute[] = ['coupling', 'complexity', 'cohesion', 'size'];
export const ATTRIBUTE_LABEL: Record<Attribute, string> = { coupling: 'Coupling', complexity: 'Complexity', cohesion: 'Lack of cohesion', size: 'Size' };
export const ATTRIBUTE_METRICS: Record<Attribute, LevelMetric[]> = {
  coupling: ['cbo', 'ca', 'noc'],
  complexity: ['wmc', 'maxCc', 'rfc', 'dit'],
  cohesion: ['lcom4'],
  size: ['loc', 'nom', 'nof'],
};

export function levelOf(value: number | undefined, b: Bounds): Level | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  let l = 0;
  for (const x of b) if (value >= x) l++;
  return l as Level;
}

/** Thresholds with the saved overrides applied. */
export function withOverrides(overrides: Partial<Thresholds> | undefined): Thresholds {
  return { ...DEFAULT_THRESHOLDS, ...(overrides ?? {}) };
}

/** Only the entries that differ from the defaults (what a snapshot keeps). */
export function overridesOf(t: Thresholds): Partial<Thresholds> {
  const out: Partial<Thresholds> = {};
  for (const k of METRIC_ORDER) if (t[k].some((v, i) => v !== DEFAULT_THRESHOLDS[k][i])) out[k] = t[k];
  return out;
}

/** Why a set of four boundaries can't be used, or undefined when it can. */
export function boundsError(b: readonly number[]): string | undefined {
  if (b.length !== 4 || b.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return 'needs four numbers';
  if (b.some((v) => v < 0)) return 'can’t be negative';
  for (let i = 1; i < 4; i++) if (b[i]! <= b[i - 1]!) return 'must increase from left to right';
  return undefined;
}

/** Reads saved threshold overrides; unknown metrics are ignored. */
export function parseThresholds(data: unknown): { thresholds: Partial<Thresholds>; errors: string[] } {
  const thresholds: Partial<Thresholds> = {};
  const errors: string[] = [];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { thresholds, errors: ['thresholds must be an object'] };
  for (const [k, v] of Object.entries(data)) {
    if (!(METRIC_ORDER as string[]).includes(k)) continue;
    const err = Array.isArray(v) ? boundsError(v as number[]) : 'needs four numbers';
    if (err) errors.push(`${METRIC_INFO[k as LevelMetric].label} ${err}`);
    else thresholds[k as LevelMetric] = [...(v as number[])] as unknown as Bounds;
  }
  return { thresholds, errors };
}
