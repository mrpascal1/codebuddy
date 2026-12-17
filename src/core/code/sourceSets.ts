import { variantTokens, type Scope } from '@/core/gradle/config';
import type { Module } from '@/core/model';

export interface FilePlace {
  module: Module;
  sourceSet: string;
  scope: Scope;
  variant?: string[];
}

/** Finds the module a file belongs to: the one whose folder is the longest prefix of its path. */
export function moduleLocator(modules: Module[]): (path: string) => Module | undefined {
  const sorted = [...modules].sort((a, b) => b.dir.length - a.dir.length);
  return (path) => sorted.find((m) => m.dir === '' || path.startsWith(m.dir + '/'));
}

/** Where a source file sits: module, source set, scope and variant names (`src/freeDebug/java` → free, debug). */
export function placeFile(path: string, module: Module): FilePlace {
  const rel = module.dir ? path.slice(module.dir.length + 1) : path;
  if (rel.startsWith('build/generated/')) return { module, sourceSet: 'generated', scope: 'main' };
  const m = /^src\/([^/]+)\//.exec(rel);
  const sourceSet = m ? m[1]! : 'main';
  const { scope, variant } = sourceSetScope(sourceSet);
  const known = [...module.buildTypes, ...module.flavors.map((f) => f.name)];
  return { module, sourceSet, scope, variant: variant ? variantTokens(variant, known) : undefined };
}

const uncap = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Scope of a source set name; Android (`testFreeDebug`, `androidTest`) and KMP (`commonMain`, `iosTest`) names. */
export function sourceSetScope(set: string): { scope: Scope; variant?: string } {
  if (set === 'main') return { scope: 'main' };
  if (set === 'androidInstrumentedTest') return { scope: 'androidTest' };
  if (set === 'androidUnitTest') return { scope: 'test' };
  for (const [prefix, scope] of [['androidTest', 'androidTest'], ['testFixtures', 'testFixtures'], ['test', 'test']] as const) {
    if (set === prefix) return { scope };
    if (set.startsWith(prefix) && /[A-Z]/.test(set.charAt(prefix.length))) return { scope, variant: uncap(set.slice(prefix.length)) };
  }
  if (set === 'sharedTest' || set === 'screenshotTest') return { scope: 'test' };
  // KMP source sets: commonMain, androidMain, jvmTest, iosArm64Test…
  if (/^[a-z][A-Za-z0-9]*Main$/.test(set)) return { scope: 'main' };
  if (/^[a-z][A-Za-z0-9]*Test$/.test(set)) return { scope: 'test' };
  // Android flavor / build type source sets: debug, demo, prodRelease…
  return { scope: 'main', variant: set };
}
