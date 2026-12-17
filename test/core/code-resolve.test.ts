import { beforeAll, describe, expect, it } from 'vitest';
import type { CodeModel } from '@/core/code/model';
import { analyzeFolderWithCode, fixturePath } from '../helpers/analyze';

let model: Awaited<ReturnType<typeof analyzeFolderWithCode>>;
let code: CodeModel;

beforeAll(async () => {
  model = await analyzeFolderWithCode(fixturePath('synthetic/code-graph'));
  code = model.code!;
});

const cls = (id: string) => code.classes.find((c) => c.id === id)!;
/** `from → to [kinds]` for every edge leaving `from`. */
function out(from: string): string[] {
  const i = code.classes.findIndex((c) => c.id === from);
  return code.edges
    .filter((e) => e.from === i)
    .map((e) => `${code.classes[e.to]!.id} [${e.kinds.join(',')}]${e.inferred ? ' inferred' : ''}`)
    .sort();
}

describe('code graph resolution', () => {
  it('places files in modules, source sets and scopes', () => {
    const place = (p: string) => {
      const f = code.files.find((x) => x.path.endsWith(p))!;
      return `${f.module} ${f.sourceSet} ${f.scope}${f.variant ? ' ' + f.variant.join('+') : ''}`;
    };
    expect(place('free/java/com/ex/app/Config.kt')).toBe(':app free main free');
    expect(place('HomeViewModelTest.kt')).toBe(':feature:home test test');
    expect(place('UserRepository.java')).toBe(':core:data main main');
  });

  it('makes one class per top-level declaration, a facade for top-level functions, and R/BuildConfig', () => {
    expect(cls('com.ex.model.User').nested).toEqual(['Address']);
    expect(cls('com.ex.model.UserId').kind).toBe('typealias');
    expect(cls('com.ex.feature.home.HomeScreenKt')).toMatchObject({ kind: 'file', name: 'HomeScreen.kt' });
    expect(cls('com.ex.ui.R')).toMatchObject({ kind: 'generated', module: ':core:ui' });
    expect(cls('com.ex.app.Config#2').module).toBe(':app');
  });

  it('resolves imports, aliases, wildcards, nested names, top-level functions and R', () => {
    expect(out('com.ex.feature.home.HomeViewModel')).toEqual([
      'com.ex.data.UserRepository [uses]',
      'com.ex.feature.home.R [uses]',
      'com.ex.model.User [uses]',
      'com.ex.ui.ComponentsKt [uses]',
    ]);
    expect(out('com.ex.data.UserRepository')).toEqual([
      'com.ex.data.Defaults [uses]',
      'com.ex.data.Repository [implements]',
      'com.ex.model.User [uses]',
    ]);
    expect(out('com.ex.app.MainActivity')).toEqual([
      'com.ex.app.Config [uses] inferred',
      'com.ex.app.Config#2 [uses] inferred',
      'com.ex.feature.home.HomeScreenKt [uses]',
      'com.ex.ui.ComponentsKt [uses]',
      'com.ex.ui.R [uses]',
    ]);
    expect(out('com.ex.feature.home.HomeScreenKt')).toEqual(['com.ex.feature.home.HomeViewModel [uses]']);
    expect(out('com.ex.feature.home.HomeViewModelTest')).toEqual(['com.ex.data.UserRepository [uses]', 'com.ex.feature.home.HomeViewModel [uses]']);
  });

  it('keeps the first reference as evidence', () => {
    const vm = code.classes.findIndex((c) => c.id === 'com.ex.data.UserRepository');
    const e = code.edges.find((x) => x.from === vm && code.classes[x.to]!.id === 'com.ex.data.Repository')!;
    expect(e).toMatchObject({ line: 8, text: 'public class UserRepository implements Repository<User> {' });
  });

  it('lists outside classes by package and drops language built-ins', () => {
    expect(cls('com.ex.feature.home.HomeViewModel').external).toEqual([
      { package: 'androidx.lifecycle', names: ['ViewModel'] },
      { package: 'kotlinx.coroutines.flow', names: ['MutableStateFlow', 'StateFlow'] },
    ]);
    // Imported explicitly, so listed even though it is a JDK class.
    expect(cls('com.ex.data.UserRepository').external).toEqual([
      { package: 'java.util', names: ['List'] },
      { package: 'javax.inject', names: ['Inject'] },
    ]);
    expect(cls('com.ex.feature.home.HomeViewModelTest').external).toEqual([{ package: 'org.junit', names: ['Test'] }]);
  });

  it('flags code that uses modules it does not declare, and declared modules no code uses', () => {
    const found = model.diagnostics
      .filter((d) => d.code === 'undeclared-module-use' || d.code === 'possibly-unused-dependency')
      .map((d) => `${d.severity} ${d.code} ${d.modules!.join(' → ')} @${d.evidence!.file}:${d.evidence!.line}`)
      .sort();
    expect(found).toEqual([
      'warning possibly-unused-dependency :app → :core:data @app/build.gradle.kts:12',
      'warning undeclared-module-use :app → :core:ui @app/src/main/java/com/ex/app/MainActivity.kt:11',
      'warning undeclared-module-use :feature:home → :core:model @feature/home/src/main/kotlin/com/ex/feature/home/HomeViewModel.kt:10',
    ]);
    const viaApi = model.diagnostics.find((d) => d.code === 'undeclared-module-use' && d.modules![1] === ':core:model')!;
    expect(viaApi.message).toContain('only gets it through the api dependency of :core:data');
  });

  it('reports resolution stats', () => {
    expect(code.stats.filesWithErrors).toBe(0);
    expect(code.stats.resolved).toBeGreaterThan(10);
  });
});
