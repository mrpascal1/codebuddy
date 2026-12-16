import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER, edgesOf, libraryUsage, moduleGraph, variantChoices } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { SNAPSHOT_FORMAT, SnapshotError, createSnapshot, parseSnapshot, snapshotFileName } from '@/core/snapshot';
import { analyzeFolder, fixturePath } from '../helpers/analyze';

async function load(rel: string): Promise<ProjectModel> {
  const g = await analyzeFolder(fixturePath(rel));
  return { ...g, stats: { files: {}, buildFilesRead: g.stats.buildFilesRead, ms: 0 } };
}

const pairs = (v: ReturnType<typeof moduleGraph>) => v.links.map((l) => `${l.from}->${l.to}`).sort();

describe('module graph view', async () => {
  const legacy = await load('synthetic/legacy-groovy');
  const composite = await load('synthetic/composite');

  it('lists build types and flavors, including flavors only seen in configuration names', () => {
    expect(variantChoices(legacy)).toEqual({ buildTypes: ['debug', 'release', 'staging'], flavors: ['free', 'paid'] });
  });

  it('aggregates declarations into one link per module pair and hides the unlinked root', () => {
    const v = moduleGraph(legacy, DEFAULT_FILTER);
    expect(pairs(v)).toEqual([':app->:data', ':app->:lib', ':lib->:data']);
    expect(v.modules.map((m) => m.id)).not.toContain(':');
    const lib = v.links.find((l) => l.to === ':data' && l.from === ':lib')!;
    expect(lib.category).toBe('api');
  });

  it('filters by flavor: freeImplementation disappears when the paid flavor is chosen', () => {
    const paid = moduleGraph(legacy, { ...DEFAULT_FILTER, flavor: 'paid' });
    expect(pairs(paid)).toEqual([':app->:lib', ':lib->:data']);
    const free = moduleGraph(legacy, { ...DEFAULT_FILTER, flavor: 'free' });
    expect(pairs(free)).toContain(':app->:data');
  });

  it('hides build-logic modules unless asked', () => {
    const ids = (f = DEFAULT_FILTER) => moduleGraph(composite, f).modules.map((m) => m.id);
    expect(ids().some((id) => id.startsWith('build-logic|'))).toBe(false);
    expect(ids({ ...DEFAULT_FILTER, showBuildLogic: true }).some((id) => id.startsWith('build-logic|'))).toBe(true);
  });

  it('draws composite-build substitutions as module links into the included build', () => {
    const v = moduleGraph(composite, DEFAULT_FILTER);
    expect(pairs(v).some((p) => p.startsWith(':app->libs-build|'))).toBe(true);
  });

  it('focus keeps only the neighbourhood, in the chosen direction', () => {
    const both = moduleGraph(legacy, DEFAULT_FILTER, { id: ':lib', depth: 1, direction: 'both' });
    expect(both.modules.map((m) => m.id).sort()).toEqual([':app', ':data', ':lib']);
    const deps = moduleGraph(legacy, DEFAULT_FILTER, { id: ':lib', depth: 1, direction: 'dependencies' });
    expect(deps.modules.map((m) => m.id).sort()).toEqual([':data', ':lib']);
    const users = moduleGraph(legacy, DEFAULT_FILTER, { id: ':data', depth: 99, direction: 'dependents' });
    expect(users.modules.map((m) => m.id).sort()).toEqual([':app', ':data', ':lib']);
  });

  it('scope filter: test-only links appear only with tests shown', () => {
    const only = (scopes: typeof DEFAULT_FILTER.scopes) => moduleGraph(composite, { ...DEFAULT_FILTER, scopes }).links.filter((l) => l.testOnly);
    expect(only(['main'])).toEqual([]);
  });

  it('inspector helpers: edges of a module and library usage', () => {
    const e = edgesOf(legacy, ':app');
    expect(e.modules.map((x) => x.to).sort()).toEqual([':data', ':lib']);
    expect(e.dependents).toEqual([]);
    expect(edgesOf(legacy, ':data').dependents.map((x) => x.from).sort()).toEqual([':app', ':lib']);
    expect(libraryUsage(legacy).get('com.jakewharton.timber:timber')?.map((x) => x.from)).toEqual([':app']);
  });
});

describe('JSON snapshot', async () => {
  const model = await load('synthetic/legacy-groovy');

  it('round-trips the model and filter', () => {
    const filter = { ...DEFAULT_FILTER, flavor: 'paid', scopes: ['main', 'test'] as typeof DEFAULT_FILTER.scopes };
    const text = JSON.stringify(createSnapshot(model, { filter }, new Date('2026-01-02T03:04:05Z')));
    const back = parseSnapshot(text);
    expect(back.format).toBe(SNAPSHOT_FORMAT);
    expect(back.createdAt).toBe('2026-01-02T03:04:05.000Z');
    expect(back.settings.filter).toEqual(filter);
    expect(back.model).toEqual(JSON.parse(JSON.stringify(model)));
  });

  it('fills in missing settings with defaults', () => {
    const s = JSON.parse(JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER })));
    delete s.settings;
    expect(parseSnapshot(JSON.stringify(s)).settings.filter).toEqual(DEFAULT_FILTER);
  });

  it('refuses files that are not snapshots, with a readable reason', () => {
    const fail = (text: string) => {
      try {
        parseSnapshot(text);
      } catch (e) {
        expect(e).toBeInstanceOf(SnapshotError);
        return (e as Error).message;
      }
      throw new Error('accepted');
    };
    expect(fail('{oops')).toMatch(/not valid JSON/);
    expect(fail('{"format":"other"}')).toMatch(/not a CodeBuddy snapshot/);
    expect(fail(JSON.stringify({ ...createSnapshot(model, { filter: DEFAULT_FILTER }), version: 99 }))).toMatch(/newer CodeBuddy/);
    const broken = JSON.parse(JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER })));
    delete broken.model.edges;
    expect(fail(JSON.stringify(broken))).toMatch(/"edges" is missing/);
    broken.model.edges = [{ from: ':nope' }];
    expect(fail(JSON.stringify(broken))).toMatch(/unknown module/);
  });

  it('names the download after the project and date', () => {
    expect(snapshotFileName({ ...model, name: 'My App!' }, new Date('2026-12-16T10:00:00Z'))).toBe('My-App-codebuddy-2026-12-16.json');
  });
});
