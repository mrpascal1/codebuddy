import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Lang } from '@/core/code/facts';
import { parseFile } from '@/core/code/parseFile';
import type { DiFileFacts } from '@/core/di/facts';
import { bindingNodeId, containerNodeId, diGraph, diLevelCounts, moduleDiUse } from '@/core/graph/diGraph';
import { DEFAULT_FILTER } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { createSnapshot, parseSnapshot } from '@/core/snapshot';
import { analyzeFolderWithCode, fixturePath, initParsers } from '../helpers/analyze';

let model: ProjectModel;

beforeAll(async () => {
  await initParsers();
  const m = await analyzeFolderWithCode(fixturePath('synthetic/di-graph'));
  model = { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
});

function di(lang: Lang, src: string): DiFileFacts {
  const f = parseFile(lang === 'kotlin' ? 'a/Sample.kt' : 'a/Sample.java', lang, src);
  expect(f.di).toBeDefined();
  return f.di!;
}

describe('DI extractor', () => {
  it('reads Hilt constructors, qualifiers and wrapped parameters in Kotlin', () => {
    const f = di(
      'kotlin',
      `
package com.ex
import javax.inject.Inject
import javax.inject.Named
import javax.inject.Provider
class Repo @Inject constructor(
    @Named("io") private val io: Dispatcher,
    private val api: Provider<Api>,
    private val lazy: dagger.Lazy<Db>,
)`,
    );
    const ctor = f.classes[0]!.ctors![0]!;
    expect(ctor.anns?.map((a) => a.name)).toEqual(['Inject']);
    expect(ctor.params.map((p) => `${p.name}:${p.type?.name}<${p.type?.args?.map((a) => a.name).join(',') ?? ''}>${p.anns?.map((a) => `@${a.name}`).join('') ?? ''}`)).toEqual([
      'io:Dispatcher<>@Named',
      'api:Provider<Api>',
      'lazy:dagger.Lazy<Db>',
    ]);
  });

  it('reads @Provides and @Binds members of a Java module', () => {
    const f = di(
      'java',
      `
package com.ex;
import dagger.*;
@Module
public abstract class M {
  @Binds abstract Repo bind(RepoImpl impl);
  @Provides static Api api(Client client) { return null; }
  void helper() {}
}`,
    );
    const c = f.classes[0]!;
    expect(c.anns?.map((a) => a.name)).toEqual(['Module']);
    expect(c.members?.map((m) => `${m.anns?.map((a) => a.name).join()} ${m.name}: ${m.type?.name}(${m.params?.map((p) => p.type?.name).join()})`)).toEqual([
      'Binds bind: Repo(RepoImpl)',
      'Provides api: Api(Client)',
    ]);
  });

  it('reads every Koin DSL definition form', () => {
    const f = di(
      'kotlin',
      `
package com.ex
import org.koin.dsl.module
import org.koin.core.module.dsl.*
import org.koin.core.qualifier.named
val appModule = module {
    includes(otherModule)
    single { Clock() }
    single(named("url")) { "https://example.com" }
    factory<Greeter> { DefaultGreeter(get(), get(named("url"))) }
    singleOf(::RepoImpl) { bind<Repo>() }
    single { Cache() }.bind<Store>()
    viewModelOf(::HomeViewModel)
    scope<MainActivity> { scoped { Session(get()) } }
}
fun start() = startKoin { modules(appModule) }
`,
    );
    const m = f.koinModules![0]!;
    expect(m.name).toBe('appModule');
    expect(m.includes).toEqual(['otherModule']);
    const defs = m.defs.map((d) => [d.kind, d.type?.name ?? '', d.ctor ?? '', d.qualifier ?? '', d.binds.join(), d.scope ?? ''].join('|'));
    expect(defs).toEqual([
      'single||Clock|||',
      'single|String||Named(url)||',
      'factory|Greeter|DefaultGreeter|||',
      'single||RepoImpl||Repo|',
      'single||Cache||Store|',
      'viewModel||HomeViewModel|||',
      'scoped||Session|||MainActivity',
    ]);
    const greeter = m.defs[2]!;
    expect(greeter.args?.map((a) => a && `${a.fn}${a.qualifier ? ` ${a.qualifier}` : ''}`)).toEqual(['get', 'get Named(url)']);
    expect(f.koinStarts?.[0]?.modules).toEqual(['appModule']);
  });

  it('reads Koin lookups in classes', () => {
    const f = di(
      'kotlin',
      `
package com.ex
import org.koin.core.component.KoinComponent
import org.koin.core.component.inject
class Screen : KoinComponent {
    private val greeter: Greeter by inject()
    private val clock = get<Clock>()
}`,
    );
    expect(f.koinUses?.map((u) => `${u.get.fn}:${u.get.type?.name ?? u.target ?? ''}`).sort()).toEqual(['get:Clock', 'inject:Greeter']);
  });
});

describe('DI resolution', () => {
  const find = (label: string, kind?: string) => model.di!.bindings.findIndex((b) => b.label === label && (!kind || b.kind === kind));

  it('detects both frameworks and the Hilt component tree', () => {
    expect(model.di!.frameworks).toEqual(['dagger', 'koin']);
    const ids = model.di!.containers.map((c) => c.id);
    expect(ids).toContain('hc:SingletonComponent');
    expect(ids).toContain('dm:com.ex.network.NetworkModule');
    const fake = model.di!.containers.find((c) => c.name === 'FakeDataModule')!;
    expect(fake.test).toBe(true);
    expect(fake.links.map((l) => `${l.kind}>${l.to}`).sort()).toEqual(['installed-in>hc:SingletonComponent', 'replaces>dm:com.ex.data.DataModule']);
    expect(model.di!.containers.find((c) => c.id === 'hc:ViewModelComponent')!.parent).toBe('hc:ActivityRetainedComponent');
  });

  it('links each need to its provider, across modules and languages', () => {
    const bindings = model.di!.bindings;
    const vm = bindings[find('HomeViewModel')]!;
    expect(vm.kind).toBe('hilt-viewmodel');
    expect(vm.container).toBe('hc:ViewModelComponent');
    const repo = vm.needs.find((n) => n.name === 'repository')!;
    // The @Binds in main code and the test replacement both provide it; the view filters by source set.
    expect(repo.targets.map((t) => `${bindings[t]!.kind}:${bindings[t]!.label}`).sort()).toEqual(['binds:UserRepository', 'provides:UserRepository']);
    expect(vm.needs.find((n) => n.name === 'savedStateHandle')!.builtin).toBe('Hilt');

    const impl = bindings[find('DefaultUserRepository')]!;
    expect(impl.kind).toBe('inject');
    expect(impl.scope).toBe('Singleton');
    expect(impl.needs[0]!.targets.map((t) => bindings[t]!.label)).toEqual(['Api']);

    const ok = bindings[find('OkHttpClient')]!;
    expect(ok.needs[0]!.qualifier).toBe('ApplicationContext');
    expect(ok.needs[0]!.builtin).toBe('Hilt');
  });

  it('reports needs nothing provides, and nothing else', () => {
    const missing = model.di!.bindings.flatMap((b) => b.needs.filter((n) => !n.targets.length && !n.builtin).map((n) => `${b.label}.${n.name}: ${n.type}`));
    expect(missing.sort()).toEqual(['MainActivity.tracker: Tracker', 'Store.cache: Cache']);
    expect(model.di!.stats.unresolved).toBe(2);
  });

  it('resolves Koin definitions, qualifiers and lookups', () => {
    const bindings = model.di!.bindings;
    const greeter = bindings[find('Greeter', 'koin-factory')]!;
    expect(greeter.needs.map((n) => `${n.type}${n.qualifier ? `@${n.qualifier}` : ''} -> ${n.targets.map((t) => bindings[t]!.label).join()}`)).toEqual([
      'Clock -> Clock',
      'String@Named(baseUrl) -> String',
    ]);
    const screen = bindings[find('Screen')]!;
    expect(screen.kind).toBe('injection-site');
    expect(screen.needs[0]!.targets.map((t) => bindings[t]!.label)).toEqual(['Greeter']);
    const app = model.di!.containers.find((c) => c.kind === 'koin-app')!;
    expect(app.links.map((l) => l.kind)).toEqual(['loads']);
  });
});

describe('DI view', () => {
  const labels = (v: ReturnType<typeof diGraph>) => v.nodes.map((n) => n.label).sort();
  const arrows = (v: ReturnType<typeof diGraph>) => {
    const label = new Map(v.nodes.map((n) => [n.id, n.label]));
    return v.links.map((l) => `${label.get(l.from)} → ${label.get(l.to)} [${l.kinds.join(',')}]`).sort();
  };

  it('containers level: components and modules, without test modules by default', () => {
    const v = diGraph(model, DEFAULT_FILTER, 'containers');
    expect(labels(v)).not.toContain('FakeDataModule');
    expect(labels(v)).toEqual(expect.arrayContaining(['SingletonComponent', 'ViewModelComponent', 'NetworkModule', 'DataModule', 'sharedModule', 'startKoin']));
    expect(arrows(v)).toEqual(
      expect.arrayContaining(['DataModule → SingletonComponent [installed-in,needs]', 'startKoin → sharedModule [loads]', 'ViewModelComponent → DataModule [needs]']),
    );
    // Both frameworks: one group each.
    expect(v.groups.map((g) => g.label).sort()).toEqual(['Dagger / Hilt', 'Koin']);

    const withTests = diGraph(model, { ...DEFAULT_FILTER, scopes: ['main', 'test'] }, 'containers');
    expect(labels(withTests)).toContain('FakeDataModule');
    expect(arrows(withTests)).toContain('FakeDataModule → DataModule [replaces]');
  });

  it('bindings level: drawn inside their containers, missing types grouped, built-ins behind a switch', () => {
    const v = diGraph(model, DEFAULT_FILTER, 'bindings');
    expect(v.nodes.filter((n) => n.type === 'missing').map((n) => n.label).sort()).toEqual(['Cache', 'Tracker']);
    expect(v.nodes.some((n) => n.type === 'builtin')).toBe(false);
    const vm = v.nodes.find((n) => n.label === 'HomeViewModel')!;
    // Only the main-code provider is drawn: no "inferred" split with the test replacement.
    const out = v.links.filter((l) => l.from === vm.id);
    expect(out.map((l) => l.inferred)).toEqual([false]);
    expect(v.groups.find((g) => g.id === 'g:hc:ViewModelComponent')?.parent).toBe('g:hc:ActivityRetainedComponent');

    const shown = diGraph(model, { ...DEFAULT_FILTER, showDiBuiltins: true }, 'bindings');
    expect(shown.nodes.filter((n) => n.type === 'builtin').map((n) => n.label).sort()).toEqual(['Context @ApplicationContext', 'SavedStateHandle']);
  });

  it('scopes to a container and focuses on a binding', () => {
    const scoped = diGraph(model, DEFAULT_FILTER, 'bindings', { container: 'dm:com.ex.network.NetworkModule' });
    expect(labels(scoped)).toEqual(['Api', 'DefaultUserRepository', 'OkHttpClient']);
    const api = model.di!.bindings.findIndex((b) => b.label === 'Api');
    const focus = diGraph(model, DEFAULT_FILTER, 'bindings', undefined, { id: bindingNodeId(api), depth: 1, direction: 'dependencies' });
    expect(labels(focus)).toEqual(['Api', 'OkHttpClient']);
    const counts = diLevelCounts(model, DEFAULT_FILTER);
    expect(counts.bindings).toBe(model.di!.bindings.length - 1);
    expect(diGraph(model, DEFAULT_FILTER, 'containers', undefined, { id: containerNodeId('hc:SingletonComponent'), depth: 1, direction: 'dependents' }).nodes.length).toBeGreaterThan(2);
  });

  it('lists the injections behind a module dependency', () => {
    const uses = moduleDiUse(model, ':core:data', ':core:network');
    expect(uses.map((u) => `${model.di!.bindings[u.binding]!.label} → ${model.di!.bindings[u.target]!.label}`)).toEqual(['DefaultUserRepository → Api']);
    expect(moduleDiUse(model, ':core:network', ':core:data')).toEqual([]);
  });

  it('survives a JSON snapshot round trip', () => {
    const back = parseSnapshot(JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER }))).model;
    expect(back.di).toEqual(model.di);
  });
});

describe.skipIf(!existsSync(fixturePath('oss/nowinandroid')))('golden: Now in Android (Hilt)', () => {
  let nia: ProjectModel;
  beforeAll(async () => {
    const m = await analyzeFolderWithCode(fixturePath('oss/nowinandroid'));
    nia = { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
  }, 120_000);

  it('finds every binding and resolves every need', () => {
    expect(nia.di!.frameworks).toEqual(['dagger']);
    expect(nia.di!.stats).toMatchObject({ providers: 92, consumers: 12, unresolved: 0 });
    const kinds = (k: string) => nia.di!.bindings.filter((b) => b.kind === k).length;
    expect([kinds('binds'), kinds('provides'), kinds('hilt-viewmodel')]).toEqual([27, 23, 7]);
  });

  it('draws @TestInstallIn modules only when test code is shown', () => {
    const names = (f: typeof DEFAULT_FILTER) => diGraph(nia, f, 'containers').nodes.map((n) => n.label);
    expect(names(DEFAULT_FILTER)).not.toContain('TestDataModule');
    expect(names({ ...DEFAULT_FILTER, scopes: ['main', 'test'] })).toContain('TestDataModule');
  });
});

describe.skipIf(!existsSync(fixturePath('oss/kampkit')))('golden: KaMPKit (Koin)', () => {
  it('reads the Koin modules', async () => {
    const m = await analyzeFolderWithCode(fixturePath('oss/kampkit'));
    expect(m.di!.frameworks).toEqual(['koin']);
    expect(m.di!.stats).toMatchObject({ providers: 23, consumers: 2 });
    expect(m.di!.containers.filter((c) => c.kind === 'koin-module').length).toBeGreaterThan(0);
  }, 120_000);
});
