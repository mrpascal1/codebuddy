import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { longestPaths, shortestCycle, stronglyConnected } from '@/core/analysis/graphAlgo';
import { allProblems, cycleNodeLabel, insightsOf, problemCategory } from '@/core/analysis/insights';
import { evaluateRules, matchLibrary, matchModule, matchName, parseRules, parseRulesText, previewRule, RULE_TEMPLATES, rulesFile, type ArchRule } from '@/core/analysis/rules';
import { codeGraph } from '@/core/graph/codeGraph';
import { DEFAULT_FILTER, moduleGraph } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { SNAPSHOT_VERSION, createSnapshot, parseSnapshot } from '@/core/snapshot';
import { analyzeFolderWithCode, fixturePath } from '../helpers/analyze';

describe('graph algorithms', () => {
  it('finds strongly connected components, self-loops included', () => {
    // 0→1→2→0, 3→3, 4→5
    const adj = [[1], [2], [0], [3], [5], []];
    const sccs = stronglyConnected(adj).map((c) => [...c].sort());
    expect(sccs).toContainEqual([0, 1, 2]);
    expect(sccs).toContainEqual([3]);
    expect(sccs).toHaveLength(2);
  });

  it('handles long chains without overflowing the stack', () => {
    const n = 200_000;
    const adj = Array.from({ length: n }, (_, i) => (i + 1 < n ? [i + 1] : [0]));
    const sccs = stronglyConnected(adj);
    expect(sccs).toHaveLength(1);
    expect(sccs[0]).toHaveLength(n);
    const { depth } = longestPaths(Array.from({ length: n }, (_, i) => (i + 1 < n ? [i + 1] : [])));
    expect(depth[0]).toBe(n - 1);
  });

  it('gives a shortest loop through a node', () => {
    // 0→1→2→3→0 and a shortcut 1→0
    const adj = [[1], [2, 0], [3], [0]];
    expect(shortestCycle(adj, new Set([0, 1, 2, 3]), 0)).toEqual([0, 1, 0]);
    expect(shortestCycle(adj, new Set([0, 1, 2, 3]), 2)).toEqual([2, 3, 0, 1, 2]);
  });

  it('measures depth with cycles counted as one step', () => {
    // 0→1, 1↔2, 2→3
    const { depth, next } = longestPaths([[1], [2], [1, 3], []]);
    expect([...depth]).toEqual([2, 1, 1, 0]);
    expect(next[0]).toBe(1);
    expect(next[3]).toBe(-1);
  });
});

describe('rule patterns', () => {
  const mod = (path: string, build = '') => ({ path, build });
  it('matches module paths by segment', () => {
    expect(matchModule(':feature:*', mod(':feature:home'))).toBe(true);
    expect(matchModule(':feature:*', mod(':feature:home:impl'))).toBe(false);
    expect(matchModule(':feature:**', mod(':feature:home:impl'))).toBe(true);
    expect(matchModule('feature:**', mod(':feature:home'))).toBe(true);
    expect(matchModule(':core:data-*', mod(':core:data-test'))).toBe(true);
    expect(matchModule(':app', mod(':app'))).toBe(true);
    expect(matchModule(':app', mod(':application'))).toBe(false);
    // Included builds need their build name, except for catch-alls.
    expect(matchModule(':legacy', mod(':legacy', 'libs-build'))).toBe(false);
    expect(matchModule('libs-build|:legacy', mod(':legacy', 'libs-build'))).toBe(true);
    expect(matchModule('**', mod(':legacy', 'libs-build'))).toBe(true);
  });

  it('matches packages and classes', () => {
    expect(matchName('**.domain.**', 'com.ex.domain')).toBe(true);
    expect(matchName('**.domain.**', 'com.ex.domain.model')).toBe(true);
    expect(matchName('**.domain.**', 'com.ex.domainx')).toBe(false);
    expect(matchName('android.**', 'android.content.Context')).toBe(true);
    expect(matchName('android.**', 'androidx.core')).toBe(false);
    expect(matchName('com.ex.*.Repo*', 'com.ex.data.RepoImpl')).toBe(true);
  });

  it('matches library coordinates', () => {
    expect(matchLibrary('com.squareup.retrofit2:*', 'com.squareup.retrofit2:retrofit')).toBe(true);
    expect(matchLibrary('com.squareup.*:*', 'com.squareup.retrofit2:retrofit')).toBe(true);
    expect(matchLibrary('androidx.room:*', 'androidx.room:room-runtime')).toBe(true);
    expect(matchLibrary('androidx.room', 'androidx.room:room-runtime')).toBe(true);
    expect(matchLibrary('*:retrofit', 'com.squareup.retrofit2:retrofit')).toBe(true);
    expect(matchLibrary('androidx.*:*', 'androidx.room:room-runtime')).toBe(true);
    expect(matchLibrary('androidx:*', 'androidx.room:room-runtime')).toBe(false);
  });
});

describe('reading rules', () => {
  it('fills in defaults and keeps ids unique', () => {
    const { rules, errors } = parseRules([
      { id: 'x', kind: 'module-deps', from: [':feature:**'], to: [':feature:**'] },
      { id: 'x', kind: 'layers', name: ' Layers ', layers: [{ name: 'a', modules: [':app'] }, { modules: [':core:**'] }], severity: 'warning' },
    ]);
    expect(errors).toEqual([]);
    expect(rules[0]).toMatchObject({ id: 'x', name: 'Module → module', enabled: true, severity: 'error', scopes: ['main'], mode: 'deny' });
    expect(rules[1]).toMatchObject({ kind: 'layers', name: 'Layers', severity: 'warning', sameLayer: 'allow', layers: [{ name: 'a' }, { name: 'Layer 2' }] });
    expect(rules[1]!.id).not.toBe('x');
  });

  it('says which rule and field are wrong', () => {
    const { rules, errors } = parseRules([
      { kind: 'nope' },
      { kind: 'imports', name: 'Domain', from: ['**.domain.**'] },
      { kind: 'module-deps', from: [':a'], to: [':b'], mode: 'maybe' },
      { kind: 'layers', layers: [{ name: 'only', modules: [':a'] }] },
      { kind: 'module-deps', from: [':a'], to: [':b'], scopes: ['prod'] },
      { kind: 'module-libraries', from: [':a'], to: ['x:*'] },
    ]);
    expect(rules).toHaveLength(1);
    expect(errors).toEqual([
      expect.stringMatching(/^Rule 1: "kind" must be one of/),
      'Rule 2 ("Domain"): "to" must be a list of patterns.',
      'Rule 3: "mode" must be "deny" or "only".',
      'Rule 4: "layers" needs at least two layers, top first.',
      expect.stringMatching(/^Rule 5: "scopes" must list some of/),
    ]);
  });

  it('reads rules files and refuses other files', () => {
    const r = RULE_TEMPLATES.map((t) => t.make());
    const back = parseRulesText(JSON.stringify(rulesFile(r)));
    expect(back.errors).toEqual([]);
    expect(back.rules).toEqual(r);
    expect(parseRulesText('{').errors[0]).toMatch(/^Not valid JSON/);
    expect(parseRulesText(JSON.stringify({ format: 'something-else', rules: [] })).errors).toEqual(['This file is not a CodeBuddy rules file.']);
    expect(parseRulesText(JSON.stringify({ format: 'codebuddy-rules', version: 9, rules: [] })).errors[0]).toMatch(/newer CodeBuddy/);
  });
});

describe('insights on the synthetic project', () => {
  let model: ProjectModel;
  beforeAll(async () => {
    const m = await analyzeFolderWithCode(fixturePath('synthetic/insights'));
    model = { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
  }, 60_000);

  it('finds the production module cycle and ignores the test back-edge', () => {
    const { cycles } = insightsOf(model);
    expect(cycles.modules.map((c) => c.example)).toEqual([[':core:x', ':core:y', ':core:x']]);
    // :core:testing → :core:x and :core:x testImplementation(:core:testing) is not a cycle.
    expect(cycles.modules.flatMap((c) => c.nodes)).not.toContain(':core:testing');
    const p = insightsOf(model).cycleProblems.find((d) => d.code === 'module-cycle')!;
    expect(p).toMatchObject({ severity: 'error', modules: [':core:x', ':core:y'] });
    expect(p.message).toContain(':core:x → :core:y → :core:x');
    expect(p.evidence?.file).toBe('core/x/build.gradle.kts');
  });

  it('finds package and class cycles in production code', () => {
    const { cycles } = insightsOf(model);
    expect(cycles.packages).toHaveLength(1);
    const pc = cycles.packages[0]!;
    expect(pc.nodes.map((id) => cycleNodeLabel(model, pc, id))).toEqual(['core.x.one', 'core.x.two']);
    expect(pc.weakest[0]).toMatchObject({ count: 1 });
    const classNames = cycles.classes.map((c) => c.nodes.map((id) => cycleNodeLabel(model, c, id)).sort().join('+')).sort();
    expect(classNames).toEqual(['A+B', 'Ping+Pong', 'Tick+Tock']);
    const pp = insightsOf(model).cycleProblems.find((d) => d.code === 'package-cycle')!;
    expect(pp.severity).toBe('warning');
    expect(pp.links?.map((l) => l.view)).toEqual(['code', 'code']);
  });

  it('computes module metrics and the longest chain', () => {
    const { metrics } = insightsOf(model);
    const m = (id: string) => metrics.modules.find((x) => x.id === id)!;
    expect(m(':app')).toMatchObject({ fanIn: 0, fanOut: 2, instability: 1, depth: 3, dependents: 0, libraries: 2 });
    expect(m(':feature:b')).toMatchObject({ fanIn: 2, fanOut: 1, depth: 1, dependents: 2 });
    // Test dependencies don't count: :core:x has :core:testing only as testImplementation.
    expect(m(':core:x')).toMatchObject({ fanIn: 4, fanOut: 1, files: 3, classes: 3 });
    expect(m(':core:x').instability).toBeCloseTo(0.2);
    expect(metrics.longestChain).toEqual([':app', ':feature:a', ':feature:b', ':core:x']);
    const pkg = metrics.packages.find((p) => p.package === 'com.ex.core.x.one')!;
    // Used from core.x.two, feature.b and core.testing.
    expect(pkg).toMatchObject({ fanIn: 3, fanOut: 1, classes: 1 });
  });

  it('runs the DI health checks', () => {
    const di = insightsOf(model).di;
    const by = (code: string) => di.filter((d) => d.code === code);
    expect(by('di-missing-binding').map((d) => [d.severity, d.message])).toEqual([['error', expect.stringContaining('No provider found for Gone, asked for by Needy.')]]);
    expect(by('di-missing-binding')[0]!.links![0]).toEqual({ view: 'di', id: 'm:com.ex.app.Gone', label: 'Gone' });
    expect(by('di-duplicate-binding').map((d) => d.message)).toEqual([expect.stringContaining('Clock is bound 2 times in SingletonComponent: ClockModule.clock, OtherClockModule.otherClock')]);
    expect(by('di-scope-mismatch').map((d) => d.message)).toEqual([
      expect.stringContaining('ActivityModule.logger is @Singleton but its module is installed in ActivityComponent; @Singleton bindings belong in SingletonComponent'),
      expect.stringContaining('Repo (in SingletonComponent) needs Screen, which is only provided in ActivityComponent'),
    ]);
    // Ping ↔ Pong is a cycle; Tick → Provider<Tock> → Tick is not.
    expect(by('di-cycle').map((d) => d.message)).toEqual([expect.stringContaining('Ping → Pong → Ping')]);
    expect(by('di-cycle')[0]!.severity).toBe('error');
    expect(by('di-unused-provider').map((d) => [d.severity, d.message])).toEqual([['info', expect.stringContaining('Logger (ActivityModule.logger)')]]);
  });

  it('checks each kind of rule', () => {
    const rules = parseRules([
      { id: 'ff', name: 'No feature → feature', kind: 'module-deps', from: [':feature:**'], to: [':feature:**'] },
      { id: 'only', name: 'Features only use core', kind: 'module-deps', from: [':feature:**'], mode: 'only', to: [':core:**'] },
      { id: 'dom', name: 'Domain is plain', kind: 'imports', from: ['**.domain.**'], to: ['android.**'], severity: 'warning' },
      { id: 'domOnly', name: 'Domain only uses core', kind: 'imports', from: ['**.domain.**'], mode: 'only', to: ['com.ex.core.y.**'] },
      { id: 'lib', name: 'No Retrofit in features', kind: 'module-libraries', from: [':feature:a'], to: ['com.squareup.retrofit2:*'] },
      { id: 'layers', name: 'Layers', kind: 'layers', layers: [{ name: 'app', modules: [':app'] }, { name: 'feature', modules: [':feature:**'] }, { name: 'core', modules: [':core:**'] }], sameLayer: 'deny' },
      { id: 'off', name: 'Off', kind: 'module-deps', enabled: false, from: ['**'], to: ['**'] },
      { id: 'tests', name: 'Tests', kind: 'module-deps', from: [':core:x'], to: [':core:testing'], scopes: ['test'] },
    ]).rules;
    const res = new Map(evaluateRules(model, rules).map((r) => [r.rule.id, r.violations]));
    expect(res.get('ff')!.map((d) => d.message)).toEqual(['No feature → feature: :feature:a depends on :feature:b through implementation.']);
    // :feature:a → :feature:b is allowed by `only` because both match `from`.
    expect(res.get('only')).toEqual([]);
    expect(res.get('dom')!.map((d) => [d.severity, d.message])).toEqual([['warning', expect.stringContaining('com.ex.core.x.domain in :core:x uses android.content (1 reference, e.g. LoadUser → Context)')]]);
    // Context is not in the allowed list; Store is.
    expect(res.get('domOnly')!.map((d) => d.message)).toEqual([expect.stringContaining('uses android.content')]);
    expect(res.get('lib')!.map((d) => d.message)).toEqual(['No Retrofit in features: :feature:a uses library com.squareup.retrofit2:retrofit through implementation.']);
    const layers = res.get('layers')!.map((d) => d.message);
    // feature:a → feature:b, both arrows of core:x ↔ core:y, and core:testing → core:x.
    expect(layers).toHaveLength(4);
    expect(layers).toContain('Layers: :feature:a and :feature:b are both in feature, whose modules must not depend on each other (implementation).');
    expect(layers.some((m) => m.startsWith('Layers: :core:x and :core:y are both in core'))).toBe(true);
    expect(layers.some((m) => m.startsWith('Layers: :core:testing and :core:x are both in core'))).toBe(true);
    expect(res.get('off')).toEqual([]);
    expect(res.get('tests')!).toHaveLength(1);
    expect(res.get('ff')![0]).toMatchObject({ code: 'rule-violation', rule: 'ff', severity: 'error', modules: [':feature:a', ':feature:b'] });
  });

  it('previews what patterns match', () => {
    const [r] = parseRules([{ kind: 'module-libraries', from: [':feature:*'], to: ['com.squareup.*:*'] }]).rules;
    expect(previewRule(model, r!).lists).toEqual([
      { count: 2, sample: [':feature:a', ':feature:b'], noun: 'module' },
      { count: 1, sample: ['com.squareup.retrofit2:retrofit'], noun: 'library' },
    ]);
    const [imp] = parseRules([{ kind: 'imports', from: ['**.domain.**'], to: ['android.**'] }]).rules;
    expect(previewRule(model, imp!).lists.map((l) => l.sample)).toEqual([['com.ex.core.x.domain'], ['android.app', 'android.content']]);
  });

  it('merges everything into Problems by category', () => {
    const rules = evaluateRules(model, [RULE_TEMPLATES[0]!.make()]);
    const all = allProblems(model, rules);
    const cats = new Map<string, number>();
    for (const d of all) cats.set(problemCategory(d), (cats.get(problemCategory(d)) ?? 0) + 1);
    expect(Object.fromEntries(cats)).toEqual({ code: 4, cycles: 2, di: 6, rules: 1 });
  });

  it('draws a cycle on its own', () => {
    const c = insightsOf(model).cycles;
    const mg = moduleGraph(model, DEFAULT_FILTER, undefined, new Set(c.modules[0]!.nodes));
    expect(mg.modules.map((m) => m.id).sort()).toEqual([':core:x', ':core:y']);
    expect(mg.links.map((l) => l.id).sort()).toEqual(['l::core:x->:core:y', 'l::core:y->:core:x']);
    const cg = codeGraph(model, DEFAULT_FILTER, 'class', undefined, undefined, new Set(c.classes[0]!.nodes));
    expect(cg.nodes).toHaveLength(2);
    expect(cg.links).toHaveLength(2);
  });

  it('keeps rules in the snapshot and refuses broken ones', () => {
    const rules: ArchRule[] = RULE_TEMPLATES.slice(0, 2).map((t) => t.make());
    const text = JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER, rules }));
    const back = parseSnapshot(text);
    expect(back.version).toBe(SNAPSHOT_VERSION);
    expect(back.settings.rules).toEqual(rules);
    // Derived results are not stored.
    expect(text).not.toContain('module-cycle');
    const v3 = JSON.parse(text);
    v3.version = 3;
    delete v3.settings.rules;
    expect(parseSnapshot(JSON.stringify(v3)).settings.rules).toEqual([]);
    const broken = JSON.parse(text);
    broken.settings.rules = [{ kind: 'bad' }];
    expect(() => parseSnapshot(JSON.stringify(broken))).toThrow(/architecture rules can't be read/);
  });
});

const nia = fixturePath('oss/nowinandroid');
const antennapod = fixturePath('oss/antennapod');

describe.skipIf(!existsSync(nia))('golden: Now in Android', () => {
  it('has no production module cycles and a clean Hilt graph', async () => {
    const m = await analyzeFolderWithCode(nia);
    const ins = insightsOf({ ...m, stats: { files: {}, buildFilesRead: 0, ms: 0 } });
    // Its three test → production back-edges are not cycles.
    expect(ins.cycles.modules).toEqual([]);
    expect(ins.di).toEqual([]);
    expect(ins.metrics.longestChain).toEqual([':app', ':feature:search:impl', ':feature:search:api', ':core:domain', ':core:data', ':core:database', ':core:model']);
    const ds = ins.metrics.modules.find((x) => x.id === ':core:designsystem')!;
    expect(ds).toMatchObject({ fanIn: 11, fanOut: 1 });
  }, 120_000);
});

describe.skipIf(!existsSync(antennapod))('golden: AntennaPod', () => {
  it('finds its package and class cycles', async () => {
    const m = await analyzeFolderWithCode(antennapod);
    const ins = insightsOf({ ...m, stats: { files: {}, buildFilesRead: 0, ms: 0 } });
    expect(ins.cycles.modules).toEqual([]);
    expect(ins.cycles.packages.map((c) => c.nodes.length)).toEqual([20, 4, 3, 3, 2, 2]);
    expect(ins.cycles.classes).toHaveLength(15);
    expect(ins.cycles.classes[0]!.nodes).toHaveLength(51);
  }, 120_000);
});
