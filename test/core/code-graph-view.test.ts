import { beforeAll, describe, expect, it } from 'vitest';
import { codeGraph, commonPackagePrefix, levelCounts, moduleCodeUse, packageNodeId } from '@/core/graph/codeGraph';
import { DEFAULT_FILTER } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { SNAPSHOT_VERSION, createSnapshot, parseSnapshot } from '@/core/snapshot';
import { analyzeFolderWithCode, fixturePath } from '../helpers/analyze';

let model: ProjectModel;

beforeAll(async () => {
  const m = await analyzeFolderWithCode(fixturePath('synthetic/code-graph'));
  model = { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
});

const labels = (v: ReturnType<typeof codeGraph>) => v.nodes.map((n) => n.label).sort();
const arrows = (v: ReturnType<typeof codeGraph>) => {
  const label = new Map(v.nodes.map((n) => [n.id, n.label]));
  return v.links.map((l) => `${label.get(l.from)} → ${label.get(l.to)}${l.inferred ? ' (inferred)' : ''}`).sort();
};

describe('code view', () => {
  it('shortens packages by the prefix most packages share', () => {
    expect(commonPackagePrefix(['com.ex.app', 'com.ex.data', 'com.ex.feature.home'])).toBe('com.ex');
    expect(commonPackagePrefix(['com.ex.app'])).toBe('com.ex.app');
    expect(commonPackagePrefix(['a.b', 'c.d'])).toBe('');
    const most = ['com.g.nia', 'com.g.nia.core.data', 'com.g.nia.core.ui', 'com.g.nia.feature.a', 'com.g.catalog', 'androidx.test.x'];
    expect(commonPackagePrefix([...most, 'com.g.nia.feature.b', 'com.g.nia.sync', 'com.g.nia.core.model', 'com.g.nia.core.db'])).toBe('com.g.nia');
  });

  it('package level: one node per package in each module, production code only by default', () => {
    const v = codeGraph(model, DEFAULT_FILTER, 'package');
    expect(labels(v)).toEqual(['app', 'data', 'feature.home', 'model', 'ui']);
    expect(arrows(v)).toEqual(['app → feature.home', 'app → ui', 'data → model', 'feature.home → data', 'feature.home → model', 'feature.home → ui']);
    expect(v.groups.map((g) => g.label).sort()).toEqual([':app', ':core:data', ':core:model', ':core:ui', ':feature:home']);
  });

  it('class level follows the flavor filter', () => {
    const all = codeGraph(model, DEFAULT_FILTER, 'class', { module: ':app' });
    expect(arrows(all)).toEqual(['MainActivity → Config (inferred)', 'MainActivity → Config (inferred)']);
    const free = codeGraph(model, { ...DEFAULT_FILTER, flavor: 'free' }, 'class', { module: ':app' });
    expect(arrows(free)).toEqual(['MainActivity → Config (inferred)']);
  });

  it('test scope adds test classes', () => {
    const v = codeGraph(model, { ...DEFAULT_FILTER, scopes: ['main', 'test'] }, 'class', { module: ':feature:home' });
    expect(labels(v)).toEqual(['HomeScreen.kt', 'HomeViewModel', 'HomeViewModelTest']);
  });

  it('focus keeps the neighbourhood across modules', () => {
    const id = `c:${model.code!.classes.findIndex((c) => c.name === 'UserRepository')}`;
    const v = codeGraph(model, DEFAULT_FILTER, 'class', undefined, { id, depth: 1, direction: 'dependents' });
    expect(labels(v)).toEqual(['HomeViewModel', 'UserRepository']);
    const deps = codeGraph(model, DEFAULT_FILTER, 'class', undefined, { id, depth: 1, direction: 'dependencies' });
    expect(labels(deps)).toEqual(['Defaults', 'Repository', 'User', 'UserRepository']);
  });

  it('draws outside packages only when asked, in their own group', () => {
    const v = codeGraph(model, { ...DEFAULT_FILTER, showExternal: true }, 'package');
    const ext = v.nodes.filter((n) => n.type === 'external').map((n) => n.label).sort();
    expect(ext).toEqual(['android.app', 'androidx.compose.runtime', 'androidx.lifecycle', 'java.util', 'javax.inject', 'kotlinx.coroutines.flow']);
    expect(v.groups.find((g) => g.id === 'g:x')?.label).toBe('Outside the project');
  });

  it('counts nodes per level and lists code use between modules', () => {
    expect(levelCounts(model, DEFAULT_FILTER)).toEqual({ package: 5, file: 10, class: 12 });
    const use = moduleCodeUse(model, ':feature:home', ':core:data').map((e) => `${model.code!.classes[e.from]!.name} → ${model.code!.classes[e.to]!.name}`);
    expect(use.sort()).toEqual(['HomeViewModel → UserRepository', 'HomeViewModelTest → UserRepository']);
    expect(packageNodeId(':app', 'com.ex.app')).toBe('p::app|com.ex.app');
  });

  it('says how many nodes there are instead of drawing past the cap', async () => {
    const { CODE_NODE_CAP } = await import('@/core/graph/codeGraph');
    expect(CODE_NODE_CAP).toBe(2000);
  });
});

describe('snapshot with code', () => {
  it('round-trips the code graph and rejects broken references', () => {
    const snap = createSnapshot(model, { filter: { ...DEFAULT_FILTER, showExternal: true } });
    expect(snap.version).toBe(SNAPSHOT_VERSION);
    const back = parseSnapshot(JSON.stringify(snap));
    expect(back.model.code!.edges.length).toBe(model.code!.edges.length);
    expect(back.settings.filter.showExternal).toBe(true);
    const broken = JSON.parse(JSON.stringify(snap));
    broken.model.code.edges[0].to = 9999;
    expect(() => parseSnapshot(JSON.stringify(broken))).toThrow(/reference that points nowhere/);
  });

  it('still opens version 1 files, which have no code graph', () => {
    const v1 = JSON.parse(JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER })));
    v1.version = 1;
    delete v1.model.code;
    delete v1.model.di;
    delete v1.settings.filter.showExternal;
    delete v1.settings.filter.showDiBuiltins;
    const back = parseSnapshot(JSON.stringify(v1));
    expect(back.model.code).toBeUndefined();
    expect(back.model.di).toBeUndefined();
    expect(back.settings.filter.showExternal).toBe(false);
    expect(back.settings.filter.showDiBuiltins).toBe(false);
  });
});
