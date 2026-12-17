import { parseRules, type ArchRule } from './analysis/rules';
import { DEFAULT_FILTER, type GraphFilter } from './graph/moduleGraph';
import type { ProjectModel } from './model';
import { parseThresholds, type Thresholds } from './quality/levels';

/**
 * A saved analysis. Nothing is stored in the browser, so this file is how results, filters and architecture rules
 * are kept between visits.
 */
export const SNAPSHOT_FORMAT = 'codebuddy-snapshot';
/**
 * 2 added the Java/Kotlin code graph (`model.code`), 3 the dependency-injection graph (`model.di`), 4 architecture
 * rules (`settings.rules`), 5 class metrics (`model.code.quality`) and edited quality thresholds
 * (`settings.thresholds`, only those that differ from the defaults). Older files still open, without what came
 * later. Cycles, metrics, levels and DI checks are not stored: they are worked out again when a snapshot is opened.
 */
export const SNAPSHOT_VERSION = 5;

export interface SnapshotSettings {
  filter: GraphFilter;
  rules: ArchRule[];
  thresholds: Partial<Thresholds>;
}

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: number;
  createdAt: string;
  model: ProjectModel;
  settings: SnapshotSettings;
}

export function createSnapshot(model: ProjectModel, settings: { filter: GraphFilter; rules?: ArchRule[]; thresholds?: Partial<Thresholds> }, now = new Date()): Snapshot {
  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    createdAt: now.toISOString(),
    model,
    settings: { filter: settings.filter, rules: settings.rules ?? [], thresholds: settings.thresholds ?? {} },
  };
}

export function snapshotFileName(model: ProjectModel, now = new Date()): string {
  const safe = model.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
  return `${safe}-codebuddy-${now.toISOString().slice(0, 10)}.json`;
}

export class SnapshotError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads a snapshot file, refusing anything that is not one (with a message a person can act on). */
export function parseSnapshot(text: string): Snapshot {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SnapshotError('This file is not valid JSON.');
  }
  if (!isObj(data) || data.format !== SNAPSHOT_FORMAT) throw new SnapshotError('This file is not a CodeBuddy snapshot.');
  if (typeof data.version !== 'number' || data.version > SNAPSHOT_VERSION) {
    throw new SnapshotError(`This snapshot was saved by a newer CodeBuddy (format ${String(data.version)}). Open it with that version.`);
  }
  const model = data.model;
  if (!isObj(model) || typeof model.name !== 'string') throw new SnapshotError('The snapshot has no project in it.');
  for (const key of ['builds', 'modules', 'libraries', 'edges', 'conventions', 'diagnostics'] as const) {
    if (!Array.isArray(model[key])) throw new SnapshotError(`The snapshot is damaged: "${key}" is missing.`);
  }
  const ids = new Set((model.modules as { id?: unknown }[]).map((m) => m.id));
  for (const e of model.edges as { from?: unknown }[]) {
    if (!ids.has(e.from)) throw new SnapshotError('The snapshot is damaged: a dependency starts at an unknown module.');
  }
  if (model.code !== undefined) checkCode(model.code, ids);
  if (model.di !== undefined) checkDi(model.di, model.code);
  const settings = isObj(data.settings) ? data.settings : {};
  const filter = { ...DEFAULT_FILTER, ...(isObj(settings.filter) ? (settings.filter as Partial<GraphFilter>) : {}) };
  let rules: ArchRule[] = [];
  if (settings.rules !== undefined) {
    const r = parseRules(settings.rules);
    if (r.errors.length) throw new SnapshotError(`The snapshot's architecture rules can't be read: ${r.errors[0]}`);
    rules = r.rules;
  }
  let thresholds: Partial<Thresholds> = {};
  if (settings.thresholds !== undefined) {
    const t = parseThresholds(settings.thresholds);
    if (t.errors.length) throw new SnapshotError(`The snapshot's quality thresholds can't be read: ${t.errors[0]}.`);
    thresholds = t.thresholds;
  }
  return {
    format: SNAPSHOT_FORMAT,
    version: data.version,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    model: model as unknown as ProjectModel,
    settings: { filter, rules, thresholds },
  };
}

function checkCode(code: unknown, moduleIds: Set<unknown>) {
  const damaged = (what: string) => new SnapshotError(`The snapshot is damaged: the code graph ${what}.`);
  if (!isObj(code) || !Array.isArray(code.files) || !Array.isArray(code.classes) || !Array.isArray(code.edges)) throw damaged('is incomplete');
  const files = code.files.length;
  const classes = code.classes as { file?: unknown; module?: unknown; external?: unknown }[];
  for (const c of classes) {
    if (typeof c.file !== 'number' || c.file >= files || !moduleIds.has(c.module) || !Array.isArray(c.external)) throw damaged('has a class that points nowhere');
  }
  for (const e of code.edges as { from?: unknown; to?: unknown }[]) {
    if (typeof e.from !== 'number' || typeof e.to !== 'number' || !classes[e.from] || !classes[e.to]) throw damaged('has a reference that points nowhere');
  }
  if (!isObj(code.stats)) throw damaged('is incomplete');
  if (code.quality !== undefined) {
    if (!Array.isArray(code.quality)) throw damaged('has unreadable class metrics');
    const units = code.quality.length;
    for (const u of code.quality as { cls?: unknown; parent?: unknown; loc?: unknown; methods?: unknown; superClass?: unknown }[]) {
      if (typeof u.cls !== 'number' || !classes[u.cls] || typeof u.parent !== 'number' || u.parent >= units || typeof u.loc !== 'number' || !Array.isArray(u.methods)) {
        throw damaged('has class metrics that point nowhere');
      }
      if (u.superClass !== undefined && (typeof u.superClass !== 'number' || u.superClass >= units)) throw damaged('has class metrics that point nowhere');
    }
  }
}

function checkDi(di: unknown, code: unknown) {
  const damaged = (what: string) => new SnapshotError(`The snapshot is damaged: the dependency-injection graph ${what}.`);
  if (!isObj(code)) throw damaged('has no code graph to point into');
  if (!isObj(di) || !Array.isArray(di.containers) || !Array.isArray(di.bindings) || !isObj(di.stats)) throw damaged('is incomplete');
  const files = (code.files as unknown[]).length;
  const ids = new Set((di.containers as { id?: unknown }[]).map((c) => c.id));
  for (const c of di.containers as { id?: unknown; parent?: unknown; links?: unknown }[]) {
    if (typeof c.id !== 'string' || !Array.isArray(c.links)) throw damaged('has a container without an id');
    if (c.parent !== undefined && !ids.has(c.parent)) throw damaged('has a container inside one that does not exist');
    for (const l of c.links as { to?: unknown }[]) if (!ids.has(l.to)) throw damaged('has a link that points nowhere');
  }
  const n = (di.bindings as unknown[]).length;
  for (const b of di.bindings as { file?: unknown; container?: unknown; needs?: unknown }[]) {
    if (typeof b.file !== 'number' || b.file >= files || !Array.isArray(b.needs)) throw damaged('has a binding that points nowhere');
    if (b.container !== undefined && !ids.has(b.container)) throw damaged('has a binding in a container that does not exist');
    for (const nd of b.needs as { targets?: unknown }[]) {
      if (!Array.isArray(nd.targets) || nd.targets.some((t) => typeof t !== 'number' || t >= n)) throw damaged('has a need that points nowhere');
    }
  }
}
