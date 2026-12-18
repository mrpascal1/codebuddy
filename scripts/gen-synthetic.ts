/**
 * Writes a large synthetic Android project for stress tests: by default 1000 Gradle modules and 50,000 Java/Kotlin
 * files, with a version catalog, a convention plugin, Hilt modules, @Inject constructors and cross-module class use.
 * The output is the same for the same arguments (seeded random numbers).
 *
 *   node scripts/gen-synthetic.ts [outDir] [--modules 1000] [--files 50000] [--if-missing]
 *
 * outDir defaults to test/fixtures/stress (git-ignored). --if-missing keeps an existing project made with the same
 * arguments by this version of the script.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name: string, dflt: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !['--modules', '--files'].includes(args[i - 1] ?? ''));
const root = fileURLToPath(new URL('..', import.meta.url));
const out = positional[0] ?? join(root, 'test/fixtures/stress');
const MODULES = flag('modules', 1000);
const FILES = flag('files', 50_000);
const STAMP = JSON.stringify({ version: 1, modules: MODULES, files: FILES });
const stampFile = join(out, '.codebuddy-stress.json');
if (args.includes('--if-missing') && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === STAMP) {
  console.log(`Using the existing stress project in ${out}`);
  process.exit(0);
}

// Mulberry32: small, fast, seeded.
let seed = 0x5eed;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;

type Layer = 'core' | 'data' | 'domain' | 'feature';
const LAYERS: Layer[] = ['core', 'data', 'domain', 'feature'];
interface Mod {
  path: string;
  dir: string;
  pkg: string;
  layer: number;
  deps: Mod[];
  classes: string[];
}

const write = (rel: string, text: string) => {
  const p = join(out, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};

rmSync(out, { recursive: true, force: true });

// Modules: an app module plus MODULES-1 library modules spread over four layers; each depends on lower layers only.
const mods: Mod[] = [];
const libs = MODULES - 1;
for (let i = 0; i < libs; i++) {
  const layer = Math.min(3, Math.floor((i / libs) * 4));
  const name = `${LAYERS[layer]}${String(i).padStart(4, '0')}`;
  mods.push({ path: `:${LAYERS[layer]}:${name}`, dir: `${LAYERS[layer]}/${name}`, pkg: `com.stress.${LAYERS[layer]}.${name}`, layer, deps: [], classes: [] });
}
for (const m of mods) {
  const lower = mods.filter((o) => o.layer < m.layer);
  const same = mods.filter((o) => o.layer === m.layer && o.path < m.path);
  const want = m.layer === 0 ? Math.min(2, same.length) : 3;
  const pool = m.layer === 0 ? same : lower;
  while (m.deps.length < Math.min(want, pool.length)) {
    const d = pick(pool);
    if (!m.deps.includes(d)) m.deps.push(d);
  }
}
const app: Mod = { path: ':app', dir: 'app', pkg: 'com.stress.app', layer: 4, deps: mods.filter((m) => m.layer === 3), classes: [] };

// Files per module, as even as possible.
const perMod = Math.floor(FILES / MODULES);
let extra = FILES - perMod * MODULES;

write('settings.gradle.kts', [
  'pluginManagement { includeBuild("build-logic") }',
  'rootProject.name = "stress"',
  ...[app, ...mods].map((m) => `include("${m.path}")`),
  '',
].join('\n'));
write('build.gradle.kts', 'plugins {\n    alias(libs.plugins.android.library) apply false\n}\n');
write('gradle/libs.versions.toml', `[versions]
hilt = "2.52"
coroutines = "1.9.0"
okhttp = "4.12.0"

[libraries]
hilt-android = { module = "com.google.dagger:hilt-android", version.ref = "hilt" }
kotlinx-coroutines-core = { module = "org.jetbrains.kotlinx:kotlinx-coroutines-core", version.ref = "coroutines" }
okhttp = { module = "com.squareup.okhttp3:okhttp", version.ref = "okhttp" }

[plugins]
android-library = { id = "com.android.library", version = "8.7.0" }
android-application = { id = "com.android.application", version = "8.7.0" }
hilt = { id = "com.google.dagger.hilt.android", version.ref = "hilt" }
`);
write('build-logic/settings.gradle.kts', 'rootProject.name = "build-logic"\ninclude(":convention")\n');
write('build-logic/convention/build.gradle.kts', `plugins { \`kotlin-dsl\` }
gradlePlugin {
    plugins {
        register("stressLibrary") {
            id = "stress.library"
            implementationClass = "StressLibraryPlugin"
        }
    }
}
`);
write('build-logic/convention/src/main/kotlin/StressLibraryPlugin.kt', `import org.gradle.api.Plugin
import org.gradle.api.Project

class StressLibraryPlugin : Plugin<Project> {
    override fun apply(target: Project) {
        with(target) {
            pluginManager.apply("com.android.library")
            pluginManager.apply("com.google.dagger.hilt.android")
            dependencies {
                add("implementation", libs.findLibrary("hilt-android").get())
                add("implementation", libs.findLibrary("kotlinx-coroutines-core").get())
            }
        }
    }
}
`);

let written = 0;
function moduleFiles(m: Mod, count: number) {
  // Class names first, so files can refer to classes declared later in the same module.
  const base = m.pkg.split('.').pop()!.replace(/^./, (c) => c.toUpperCase());
  for (let i = 0; i < count; i++) m.classes.push(`${base}C${String(i).padStart(3, '0')}`);
  m.classes.forEach((cls, i) => {
    const java = i % 5 === 4;
    const sub = `p${i % 4}`;
    const pkg = `${m.pkg}.${sub}`;
    const local = Array.from({ length: 2 }, () => m.classes[Math.floor(rand() * m.classes.length)]!).filter((c) => c !== cls);
    const remote = m.deps.length ? [pick(m.deps), pick(m.deps)].map((d) => ({ d, c: pick(d.classes.length ? d.classes : [d.pkg]) })) : [];
    const imports = [
      ...local.map((c) => `${m.pkg}.p${m.classes.indexOf(c) % 4}.${c}`),
      ...remote.filter((r) => r.d.classes.includes(r.c)).map((r) => `${r.d.pkg}.p${r.d.classes.indexOf(r.c) % 4}.${r.c}`),
    ];
    const deps = [...new Set(imports)].map((fqn) => fqn.split('.').pop()!);
    const dir = `${m.dir}/src/main/${java ? 'java' : 'kotlin'}/${pkg.replaceAll('.', '/')}`;
    write(`${dir}/${cls}.${java ? 'java' : 'kt'}`, java ? javaClass(pkg, cls, imports, deps) : kotlinClass(pkg, cls, imports, deps, i));
    written++;
  });
  // One Hilt module per library module.
  if (m.classes.length) {
    const first = m.classes[0]!;
    write(`${m.dir}/src/main/kotlin/${m.pkg.replaceAll('.', '/')}/di/${first}Module.kt`, `package ${m.pkg}.di

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Named
import ${m.pkg}.p0.${first}

@Module
@InstallIn(SingletonComponent::class)
object ${first}Module {
    @Provides
    @Named("${first}Label")
    fun label(dep: ${first}): String = dep.toString()
}
`);
  }
}

function kotlinClass(pkg: string, cls: string, imports: string[], deps: string[], i: number) {
  const params = deps.map((d, k) => `    private val dep${k}: ${d},`).join('\n');
  const body = Array.from({ length: 3 }, (_, f) => `    fun step${f}(input: Int): Int {
        var acc = input
        for (n in 0 until ${f + 2}) {
            if (acc % ${f + 2} == 0 && n > 0) acc += n else acc -= 1
        }
        return when {
            acc > 100 -> acc / 2
            acc < 0 -> -acc
            else -> acc
        }
    }`).join('\n\n');
  const kind = i % 7 === 0 ? 'open class' : 'class';
  return `package ${pkg}

import javax.inject.Inject
${imports.map((x) => `import ${x}`).join('\n')}

${kind} ${cls} @Inject constructor(
${params}
) {
    private var counter = 0

${body}

    fun touch(): Int {
        counter++
        return counter${deps.map((_, k) => ` + dep${k}.hashCode()`).join('')}
    }
}
`;
}

function javaClass(pkg: string, cls: string, imports: string[], deps: string[]) {
  const fields = deps.map((d, k) => `    private final ${d} dep${k};`).join('\n');
  const params = deps.map((d, k) => `${d} dep${k}`).join(', ');
  const assigns = deps.map((_, k) => `        this.dep${k} = dep${k};`).join('\n');
  return `package ${pkg};

import javax.inject.Inject;
${imports.map((x) => `import ${x};`).join('\n')}

public class ${cls} {
${fields}
    private int counter;

    @Inject
    public ${cls}(${params}) {
${assigns}
    }

    public int step(int input) {
        int acc = input;
        for (int n = 0; n < 4; n++) {
            if (acc % 3 == 0 && n > 0) {
                acc += n;
            } else if (acc > 50) {
                acc /= 2;
            } else {
                acc -= 1;
            }
        }
        switch (acc % 3) {
            case 0: return acc;
            case 1: return -acc;
            default: return acc * 2;
        }
    }

    public int touch() {
        counter++;
        return counter;
    }
}
`;
}

// Lower layers first, so higher modules can refer to their classes.
for (const m of mods) {
  const n = perMod + (extra-- > 0 ? 1 : 0);
  // Module count includes the Hilt module file.
  moduleFiles(m, Math.max(0, n - 1));
  write(`${m.dir}/build.gradle.kts`, `plugins {
    id("stress.library")
}

android { namespace = "${m.pkg}" }

dependencies {
${m.deps.map((d) => `    implementation(project("${d.path}"))`).join('\n')}
    implementation(libs.okhttp)
}
`);
}
moduleFiles(app, perMod - 1);
write('app/build.gradle.kts', `plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.hilt)
}

android { namespace = "com.stress.app" }

dependencies {
${app.deps.map((d) => `    implementation(project("${d.path}"))`).join('\n')}
    implementation(libs.hilt.android)
}
`);
write('app/src/main/kotlin/com/stress/app/StressApp.kt', `package com.stress.app

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class StressApp : Application()
`);

writeFileSync(stampFile, STAMP);
console.log(`Wrote ${MODULES} modules and ${written} classes to ${out}`);
