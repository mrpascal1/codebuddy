import { beforeAll, describe, expect, it } from 'vitest';
import { parseCatalog } from '@/core/gradle/catalog';
import { parseConfiguration, variantTokens } from '@/core/gradle/config';
import { groovyToIr } from '@/core/gradle/groovyIr';
import { render, type Stmt } from '@/core/gradle/ir';
import { parseKotlinToIr } from '@/core/gradle/kotlinParse';
import { interpret } from '@/core/gradle/script';
import { accessorName, joinPath } from '@/core/gradle/paths';
import { initParsers } from '../helpers/analyze';

beforeAll(() => initParsers());

/** Flattens statements to `line: rendered` strings, descending into lambdas. */
function lines(stmts: Stmt[], depth = 0): string[] {
  const out: string[] = [];
  for (const s of stmts) {
    const pad = '  '.repeat(depth);
    if (s.k === 'expr') {
      out.push(`${pad}${render(s.e)}`);
      if (s.e.k === 'call' && s.e.lambda) out.push(...lines(s.e.lambda, depth + 1));
    } else if (s.k === 'assign') out.push(`${pad}${render(s.target)} ${s.op} ${render(s.value)}`);
    else if (s.k === 'if') {
      out.push(`${pad}if ${s.cond}`);
      out.push(...lines(s.then, depth + 1));
    } else if (s.k === 'val') out.push(`${pad}val ${s.name}`);
    else out.push(`${pad}<${s.k}>`);
  }
  return out;
}

const opts = { catalogNames: new Set(['libs']) };

describe('Groovy reader', () => {
  it('reads command calls, chains, named arguments and closures', () => {
    const ir = groovyToIr(`
plugins {
    id 'com.android.application' version '8.0.0' apply false
    alias(libs.plugins.kotlin.android)
}
apply plugin: 'kotlin-kapt'
apply from: "$rootDir/gradle/common.gradle"
android {
    namespace "a.b"
    productFlavors { free { dimension "tier" } }
}
dependencies {
    implementation project(':core:data')
    implementation(libs.androidx.core) { exclude group: 'x' }
    api platform(libs.compose.bom), 'g:a:1'
    testImplementation group: 'junit', name: 'junit', version: '4.13'
}
`);
    expect(lines(ir)).toEqual([
      'plugins() { … }',
      '  id("com.android.application").version("8.0.0").apply(false)',
      '  alias(libs.plugins.kotlin.android)',
      'apply(plugin = "kotlin-kapt")',
      'apply(from = "$rootDir/gradle/common.gradle")',
      'android() { … }',
      '  namespace("a.b")',
      '  productFlavors() { … }',
      '    free() { … }',
      '      dimension("tier")',
      'dependencies() { … }',
      '  implementation(project(":core:data"))',
      '  implementation(libs.androidx.core) { … }',
      '    exclude(group = "x")',
      '  api(platform(libs.compose.bom), "g:a:1")',
      '  testImplementation(group = "junit", name = "junit", version = "4.13")',
    ]);
  });

  it('keeps reading after a construct it does not understand', () => {
    const ir = groovyToIr(`
dependencies {
    implementation project(':a')
    ) weird ( stuff
    implementation project(':b')
}
`);
    const deps = interpret(ir, 'build.gradle', opts).deps.map((d) => d.notation);
    expect(deps).toEqual([
      { k: 'project', path: ':a' },
      { k: 'project', path: ':b' },
    ]);
  });

  it('always terminates on malformed input', () => {
    const junk = ['{', '}', '(', ')', '[', ']', '"', "'", 'a', ':', ',', '=', '\n', '->', '.', 'if', 'def', '@', '$', '/*', '//', '1'];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 300; i++) {
      const src = Array.from({ length: 60 }, () => junk[Math.floor(rnd() * junk.length)]).join(' ');
      expect(() => groovyToIr(src)).not.toThrow();
    }
  });

  it('handles strings, comments and multi-line arguments', () => {
    const ir = groovyToIr(`
// comment with 'quote'
/* block
   comment */
include ':a',
        ':b'
def v = """multi
line"""
rootProject.name = 'x' // trailing
`);
    expect(lines(ir)).toEqual(['include(":a", ":b")', 'val v', 'rootProject.name = "x"']);
  });

  it('reads if/else and method declarations', () => {
    const ir = groovyToIr(`
if (project.hasProperty('x')) {
    apply plugin: 'a'
} else {
    apply plugin: 'b'
}
def helper(a, b) {
    println a
}
`);
    expect(ir.map((s) => s.k)).toEqual(['if', 'fun']);
    const facts = interpret(ir, 'build.gradle', opts);
    expect(facts.plugins.map((p) => [p.ref, p.conditions.map((c) => c.text)])).toEqual([
      [{ k: 'id', id: 'a' }, ["project.hasProperty('x')"]],
      [{ k: 'id', id: 'b' }, ["!(project.hasProperty('x'))"]],
    ]);
  });
});

describe('Kotlin reader', () => {
  it('converts build scripts, including configure<T> { } and infix plugin versions', () => {
    const ir = parseKotlinToIr(`
plugins {
    id("com.a") version "1.0" apply false
    \`kotlin-dsl\`
}
extensions.configure<LibraryExtension> {
    namespace = "x"
}
dependencies {
    "implementation"(project(":core:ui"))
    testImplementation("g:a:$v") { exclude(group = "x") }
}
`);
    expect(lines(ir)).toEqual([
      'plugins() { … }',
      '  id("com.a").version("1.0").apply(false)',
      '  kotlin-dsl',
      'extensions.configure<LibraryExtension>() { … }',
      '  namespace = "x"',
      'dependencies() { … }',
      '  "implementation"(project(":core:ui"))',
      '  testImplementation("g:a:$v") { … }',
      '    exclude(group = "x")',
    ]);
  });

  it('reads plugins from a convention plugin class', () => {
    const ir = parseKotlinToIr(`
class Conv : Plugin<Project> {
    override fun apply(target: Project) {
        with(target) {
            with(pluginManager) { apply("x.y") }
            apply(plugin = "a.b")
            dependencies { add("implementation", project(":core")) }
        }
    }
}
`);
    const cls = ir[0];
    expect(cls?.k).toBe('class');
    if (cls?.k !== 'class') return;
    const apply = cls.body.find((s) => s.k === 'fun');
    if (apply?.k !== 'fun') throw new Error('no apply');
    const facts = interpret(apply.body, 'Conv.kt', opts);
    expect(facts.plugins.map((p) => p.ref)).toEqual([
      { k: 'id', id: 'x.y' },
      { k: 'id', id: 'a.b' },
    ]);
    expect(facts.deps.map((d) => [d.configuration, d.notation])).toEqual([['implementation', { k: 'project', path: ':core' }]]);
  });
});

describe('interpreter', () => {
  it('reads settings in both languages', () => {
    const kts = interpret(
      parseKotlinToIr(`
pluginManagement { includeBuild("build-logic") }
rootProject.name = "demo"
enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")
include(":app", ":core:data")
project(":core:data").projectDir = file("libs/data")
includeBuild("../shared")
`),
      'settings.gradle.kts',
      opts,
    ).settings;
    expect(kts.rootName).toBe('demo');
    expect(kts.typesafeAccessors).toBe(true);
    expect(kts.includes.map((i) => i.path)).toEqual([':app', ':core:data']);
    expect(kts.projectDirs.map((p) => [p.path, p.dir])).toEqual([[':core:data', 'libs/data']]);
    expect(kts.includeBuilds.map((b) => [b.dir, b.pluginManagement])).toEqual([
      ['build-logic', true],
      ['../shared', false],
    ]);

    const groovy = interpret(
      groovyToIr(`
include ':app'
include 'lib'
project(':lib').projectDir = new File(rootDir, 'modules/lib')
files('x').each { include it }
`),
      'settings.gradle',
      opts,
    ).settings;
    expect(groovy.includes.map((i) => i.path)).toEqual([':app', ':lib']);
    expect(groovy.projectDirs.map((p) => p.dir)).toEqual(['modules/lib']);
    expect(groovy.dynamicIncludes).toHaveLength(1);
  });

  it('reads KMP source sets in every common form', () => {
    const facts = interpret(
      parseKotlinToIr(`
kotlin {
    androidTarget()
    listOf(iosX64(), iosArm64()).forEach { it.binaries.framework { } }
    sourceSets {
        commonMain.dependencies { implementation(libs.koin.core) }
        val iosMain by getting { dependencies { implementation("io.ktor:ktor-client-ios:2.0") } }
        getByName("jvmTest").dependencies { implementation(projects.core) }
        androidMain { dependencies { api(project(":x")) } }
    }
}
`),
      'build.gradle.kts',
      opts,
    );
    expect(facts.kmpTargets.sort()).toEqual(['android', 'iosArm64', 'iosX64']);
    expect(facts.deps.map((d) => d.configuration)).toEqual([
      'commonMainImplementation',
      'iosMainImplementation',
      'jvmTestImplementation',
      'androidMainApi',
    ]);
  });

  it('records dependency notations', () => {
    const facts = interpret(
      parseKotlinToIr(`
val bom = libs.findLibrary("compose-bom").get()
dependencies {
    implementation(platform(bom))
    implementation(libs.bundles.ktor)
    implementation(kotlin("stdlib"))
    implementation(projects.core.dataTest)
    implementation(files("libs/a.jar"))
    testImplementation(testFixtures(project(":lib")))
    implementation(Deps.timber)
}
`),
      'build.gradle.kts',
      opts,
    );
    expect(facts.deps.map((d) => [d.notation, !!d.platform, !!d.testFixtures])).toEqual([
      [{ k: 'catalogLib', catalog: 'libs', key: 'compose.bom' }, true, false],
      [{ k: 'catalogBundle', catalog: 'libs', key: 'ktor' }, false, false],
      [{ k: 'coords', group: 'org.jetbrains.kotlin', name: 'kotlin-stdlib', version: undefined }, false, false],
      [{ k: 'accessor', segments: ['core', 'dataTest'] }, false, false],
      [{ k: 'files', text: 'files("libs/a.jar")' }, false, false],
      [{ k: 'project', path: ':lib' }, false, true],
      [{ k: 'unknown', text: 'Deps.timber' }, false, false],
    ]);
  });
});

describe('configuration names', () => {
  it.each([
    ['implementation', { base: 'implementation', scope: 'main' }],
    ['api', { base: 'api', scope: 'main' }],
    ['testImplementation', { base: 'implementation', scope: 'test' }],
    ['testDemoImplementation', { base: 'implementation', scope: 'test', variant: 'demo' }],
    ['androidTestImplementation', { base: 'implementation', scope: 'androidTest' }],
    ['debugImplementation', { base: 'implementation', scope: 'main', variant: 'debug' }],
    ['freeDebugApi', { base: 'api', scope: 'main', variant: 'freeDebug' }],
    ['ksp', { base: 'ksp', scope: 'main' }],
    ['kspTest', { base: 'ksp', scope: 'test' }],
    ['kspAndroidTest', { base: 'ksp', scope: 'androidTest' }],
    ['kapt', { base: 'kapt', scope: 'main' }],
    ['compileOnlyApi', { base: 'compileOnlyApi', scope: 'main' }],
    ['testFixturesImplementation', { base: 'implementation', scope: 'testFixtures' }],
    ['coreLibraryDesugaring', { base: 'coreLibraryDesugaring', scope: 'main' }],
  ])('%s', (name, expected) => {
    expect(parseConfiguration(name)).toMatchObject(expected);
  });

  it('reads KMP source-set configurations', () => {
    expect(parseConfiguration('commonMainImplementation', true)).toMatchObject({ base: 'implementation', sourceSet: 'commonMain', scope: 'main' });
    expect(parseConfiguration('iosTestImplementation', true)).toMatchObject({ sourceSet: 'iosTest', scope: 'test' });
    expect(parseConfiguration('kspCommonMainMetadata')).toMatchObject({ base: 'ksp', sourceSet: 'commonMain' });
  });

  it('splits variants into known flavor and build type names', () => {
    expect(variantTokens('freeDebug', ['free', 'paid', 'debug', 'release'])).toEqual(['free', 'debug']);
    expect(variantTokens('demoStaging', ['debug'])).toEqual(['demo', 'staging']);
  });
});

describe('version catalogs', () => {
  it('reads libraries, versions, bundles and plugins with Gradle alias rules', () => {
    const cat = parseCatalog(
      'libs',
      'gradle/libs.versions.toml',
      `
[versions]
kotlin = "2.0.0"
okhttp = { strictly = "4.12.0" }

[libraries]
okhttp = { module = "com.squareup.okhttp3:okhttp", version.ref = "okhttp" }
androidx-lifecycle-runtimeCompose = { group = "androidx.lifecycle", name = "lifecycle-runtime-compose", version = "2.8.0" }
junit = "junit:junit:4.13.2"
broken = { version.ref = "nope" }
uses_missing = { module = "a:b", version.ref = "nope" }

[bundles]
net = ["okhttp", "androidx-lifecycle-runtimeCompose"]

[plugins]
kotlin-android = { id = "org.jetbrains.kotlin.android", version.ref = "kotlin" }
`,
    );
    expect(cat.libraries.get('okhttp')).toMatchObject({ group: 'com.squareup.okhttp3', name: 'okhttp', version: '4.12.0' });
    expect(cat.libraries.get('androidx.lifecycle.runtimeCompose')?.name).toBe('lifecycle-runtime-compose');
    expect(cat.libraries.get('junit')?.version).toBe('4.13.2');
    expect(cat.bundles.get('net')?.libraries).toEqual(['okhttp', 'androidx.lifecycle.runtimeCompose']);
    expect(cat.plugins.get('kotlin.android')).toMatchObject({ id: 'org.jetbrains.kotlin.android', version: '2.0.0' });
    expect(cat.problems).toEqual([
      'libraries.broken: version.ref "nope" is not declared in [versions]',
      'libraries.broken: could not read the module coordinates',
      'libraries.uses_missing: version.ref "nope" is not declared in [versions]',
    ]);
  });
});

describe('paths', () => {
  it('joins and refuses to leave the folder', () => {
    expect(joinPath('app', '../gradle/x.gradle')).toBe('gradle/x.gradle');
    expect(joinPath('', '../outside')).toBeUndefined();
  });
  it('builds typesafe accessor names', () => {
    expect(accessorName('ui-test-hilt-manifest')).toBe('uiTestHiltManifest');
    expect(accessorName('data_test')).toBe('dataTest');
  });
});
