import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DependencyEdge, ProjectModel } from '@/core/model';
import { analyzeFolder, fixturePath } from '../helpers/analyze';

type Model = Awaited<ReturnType<typeof analyzeFolder>>;

const edge = (m: Model, from: string, to: string) => m.edges.filter((e) => e.from === from && e.to === to);
const viaNames = (e: DependencyEdge | undefined) => e?.via?.map((v) => `${v.kind}:${v.name}`);

/** Compact, stable text form of a model, used as a golden file for the pinned open-source fixtures. */
function summary(m: Model | ProjectModel): string {
  const lines: string[] = [`project ${m.name}`];
  for (const b of m.builds) lines.push(`build ${b.name || '(main)'} ${b.role} dir=${b.dir || '.'} catalogs=${b.catalogs.map((c) => c.name).join(',')}`);
  for (const mod of m.modules) {
    lines.push(`module ${mod.id} ${mod.kind}${mod.namespace ? ` ns=${mod.namespace}` : ''}${mod.flavors.length ? ` flavors=${mod.flavors.map((f) => f.name).join(',')}` : ''}`);
    lines.push(`  plugins ${mod.plugins.map((p) => p.id).sort().join(' ')}`);
  }
  for (const c of m.conventions) lines.push(`convention ${c.id} ${c.kind} applied-by=${c.appliedBy.length}`);
  const edges = m.edges
    .map((e) => `${e.from} -> ${e.to} [${e.configuration}] ${e.target} ${e.confidence}${e.via?.length ? ` via ${e.via.map((v) => `${v.kind}:${v.name}`).join('>')}` : ''}`)
    .sort();
  lines.push(...edges);
  for (const d of m.diagnostics) lines.push(`diagnostic ${d.severity} ${d.code} ${d.message} (${d.modules?.length ?? 0} modules)`);
  return `${lines.join('\n')}\n`;
}

describe('synthetic: composite build with a precompiled convention plugin', async () => {
  const m = await analyzeFolder(fixturePath('synthetic/composite'));

  it('finds the main build, the plugin build and the included library build', () => {
    expect(m.builds.map((b) => [b.name, b.role])).toEqual([
      ['', 'main'],
      ['build-logic', 'plugin'],
      ['libs-build', 'included'],
    ]);
    expect(m.modules.find((x) => x.id === ':feature:home')?.dir).toBe('features/home');
  });

  it('applies the precompiled script plugin and its bundle', () => {
    const conv = m.conventions.find((c) => c.id === 'acme.android');
    expect(conv).toMatchObject({ kind: 'precompiled-script', appliedBy: [':app', ':feature:home'] });
    const logging = edge(m, ':feature:home', 'com.squareup.okhttp3:logging-interceptor')[0];
    expect(viaNames(logging)).toEqual(['convention:acme.android', 'bundle:libs.bundles.network']);
    expect(logging?.evidence).toMatchObject({ file: 'build-logic/convention/src/main/kotlin/acme.android.gradle.kts', line: 8 });
  });

  it('evaluates withPlugin conditions per module', () => {
    expect(edge(m, ':app', 'org.jetbrains.kotlin:kotlin-stdlib')).toHaveLength(1);
    expect(edge(m, ':feature:home', 'org.jetbrains.kotlin:kotlin-stdlib')).toHaveLength(0);
  });

  it('substitutes included-build projects for matching coordinates', () => {
    expect(edge(m, ':app', 'libs-build|:shiny')[0]).toMatchObject({ target: 'module' });
    expect(viaNames(edge(m, ':app', 'libs-build|:legacy')[0])).toEqual(['substitution:org.legacy:old-name']);
  });

  it('reports missing projects and catalog aliases with their location', () => {
    expect(m.diagnostics.map((d) => [d.code, d.evidence?.file, d.evidence?.line])).toEqual([
      ['missing-project', 'features/home/build.gradle.kts', 6],
      ['unknown-catalog-alias', 'features/home/build.gradle.kts', 7],
    ]);
  });
});

describe('synthetic: legacy Groovy build with buildSrc and ext', async () => {
  const m = await analyzeFolder(fixturePath('synthetic/legacy-groovy'));

  it('reads flavors and extra build types', () => {
    const app = m.modules.find((x) => x.id === ':app')!;
    expect(app.flavors).toEqual([
      { name: 'free', dimension: 'tier' },
      { name: 'paid', dimension: 'tier' },
    ]);
    expect(app.buildTypes).toEqual(['release', 'debug', 'staging']);
  });

  it('resolves ext maps, buildSrc constants and interpolated versions', () => {
    expect(edge(m, ':app', 'com.google.code.gson:gson')).toHaveLength(1);
    expect(edge(m, ':app', 'com.jakewharton.timber:timber')).toHaveLength(1);
    expect(edge(m, ':app', 'androidx.core:core')).toHaveLength(1);
    expect(edge(m, ':app', 'com.android.support:appcompat-v7')[0]?.version).toBe('28.0.0');
    expect(edge(m, ':app', 'com.squareup.retrofit2:retrofit')).toHaveLength(1);
  });

  it('keeps conditional dependencies, marked as inferred', () => {
    expect(edge(m, ':app', 'com.google.firebase:firebase-crashlytics')[0]).toMatchObject({
      confidence: 'inferred',
      conditions: ["project.hasProperty('withCrashlytics')"],
    });
  });

  it('applies script plugins from subprojects { } to every subproject', () => {
    for (const id of [':app', ':lib', ':data']) {
      expect(viaNames(edge(m, id, 'junit:junit')[0])).toEqual(['subprojects:build.gradle', 'script:gradle/common.gradle']);
    }
    expect(edge(m, ':', 'junit:junit')).toHaveLength(0);
  });

  it('reads variant and project-path forms', () => {
    expect(edge(m, ':app', ':data')[0]).toMatchObject({ configuration: 'freeImplementation', variantTokens: ['free'] });
    expect(edge(m, ':lib', ':data')[0]?.configuration).toBe('api');
    expect(m.modules.find((x) => x.id === ':data')?.kind).toBe('jvm');
  });
});

const OSS = ['nowinandroid', 'nowinandroid-koin', 'kampkit', 'antennapod'] as const;

for (const name of OSS) {
  const dir = fixturePath(`oss/${name}`);
  describe.skipIf(!existsSync(dir))(`golden: ${name}`, async () => {
    const m = existsSync(dir) ? await analyzeFolder(dir) : undefined;
    it('matches the reviewed summary', async () => {
      await expect(summary(m!)).toMatchFileSnapshot(`../golden/${name}.txt`);
    });
    it('has one module per include in settings, plus the root project', () => {
      const settings = ['settings.gradle.kts', 'settings.gradle'].map((f) => `${dir}/${f}`).find(existsSync)!;
      const text = readFileSync(settings, 'utf8');
      const includes = [...text.matchAll(/^\s*include(?=[\s(])\s*\(?(.+?)\)?\s*$/gm)].flatMap((x) => x[1]!.match(/["'][^"']+["']/g) ?? []);
      expect(m!.modules.filter((x) => x.build === '').length).toBe(includes.length + 1);
    });
  });
}

describe.skipIf(!existsSync(fixturePath('oss/nowinandroid')))('hand-checked: Now in Android', async () => {
  const m = existsSync(fixturePath('oss/nowinandroid')) ? await analyzeFolder(fixturePath('oss/nowinandroid')) : undefined!;

  it('app/build.gradle.kts dependencies', () => {
    // app/build.gradle.kts: implementation(projects.feature.foryou.impl), testDemoImplementation(projects.core.screenshotTesting),
    // baselineProfile(projects.benchmarks), debugImplementation(projects.uiTestHiltManifest)
    expect(edge(m, ':app', ':feature:foryou:impl')[0]).toMatchObject({ configuration: 'implementation', confidence: 'exact' });
    expect(edge(m, ':app', ':core:screenshot-testing')[0]).toMatchObject({ configuration: 'testDemoImplementation', variantTokens: ['demo'] });
    expect(edge(m, ':app', ':benchmarks')[0]?.configuration).toBe('baselineProfile');
    expect(edge(m, ':app', ':ui-test-hilt-manifest')[0]?.configuration).toBe('debugImplementation');
  });

  it('feature impl modules get :core:ui from the feature.impl convention plugin', () => {
    // build-logic/convention/src/main/kotlin/AndroidFeatureImplConventionPlugin.kt: "implementation"(project(":core:ui"))
    const e = edge(m, ':feature:foryou:impl', ':core:ui')[0];
    expect(viaNames(e)).toEqual(['convention:nowinandroid.android.feature.impl']);
    expect(e?.evidence.file).toBe('build-logic/convention/src/main/kotlin/AndroidFeatureImplConventionPlugin.kt');
  });

  it('follows helper functions into their own files', () => {
    // KotlinAndroid.kt: configureKotlinAndroid() adds coreLibraryDesugaring(libs.findLibrary("android.desugarJdkLibs"))
    const e = edge(m, ':core:data', 'com.android.tools:desugar_jdk_libs')[0];
    expect(e?.evidence.file).toBe('build-logic/convention/src/main/kotlin/com/google/samples/apps/nowinandroid/KotlinAndroid.kt');
  });

  it('applies Hilt only to modules whose conventions apply it, and picks the Android branch', () => {
    // HiltConventionPlugin.kt: withPlugin("com.android.base") → hilt.android; withPlugin("org.jetbrains.kotlin.jvm") → hilt.core
    expect(edge(m, ':feature:foryou:impl', 'com.google.dagger:hilt-android')).toHaveLength(1);
    expect(edge(m, ':feature:foryou:impl', 'com.google.dagger:hilt-core')).toHaveLength(0);
  });
});
