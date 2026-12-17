import { DEFAULT_FILTER, type GraphFilter } from './graph/moduleGraph';
import type { ProjectModel } from './model';

/**
 * A saved analysis. Nothing is stored in the browser, so this file is how results, filters and
 * (later) architecture rules are kept between visits.
 */
export const SNAPSHOT_FORMAT = 'codebuddy-snapshot';
/** 2 added the Java/Kotlin code graph (`model.code`); version 1 files still open, without it. */
export const SNAPSHOT_VERSION = 2;

export interface SnapshotSettings {
  filter: GraphFilter;
}

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: number;
  createdAt: string;
  model: ProjectModel;
  settings: SnapshotSettings;
}

export function createSnapshot(model: ProjectModel, settings: SnapshotSettings, now = new Date()): Snapshot {
  return { format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, createdAt: now.toISOString(), model, settings };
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
  const settings = isObj(data.settings) ? data.settings : {};
  const filter = { ...DEFAULT_FILTER, ...(isObj(settings.filter) ? (settings.filter as Partial<GraphFilter>) : {}) };
  return {
    format: SNAPSHOT_FORMAT,
    version: data.version,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    model: model as unknown as ProjectModel,
    settings: { filter },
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
}
