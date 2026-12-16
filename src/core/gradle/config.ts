/**
 * Reads a Gradle configuration name such as `testDemoImplementation`, `freeDebugApi`, `kspAndroidTest`
 * or `commonMainImplementation` into its parts.
 */
export type Scope = 'main' | 'test' | 'androidTest' | 'testFixtures' | 'other';

/** Broad groups used for colours and filters. */
export type ConfigCategory = 'api' | 'implementation' | 'compileOnly' | 'runtimeOnly' | 'processor' | 'tooling' | 'other';

export interface ConfigInfo {
  /** `implementation`, `api`, `ksp`… */
  base: string;
  category: ConfigCategory;
  scope: Scope;
  /** Variant part, e.g. `demo`, `freeDebug`; undefined for all variants. */
  variant?: string;
  /** KMP source set, e.g. `commonMain`, `iosTest`. */
  sourceSet?: string;
}

const BASES: [string, ConfigCategory][] = [
  ['compileOnlyApi', 'compileOnly'],
  ['implementation', 'implementation'],
  ['api', 'api'],
  ['compileOnly', 'compileOnly'],
  ['runtimeOnly', 'runtimeOnly'],
  ['annotationProcessor', 'processor'],
  ['kapt', 'processor'],
  ['ksp', 'processor'],
  ['lintChecks', 'tooling'],
  ['lintPublish', 'tooling'],
  ['coreLibraryDesugaring', 'tooling'],
  ['baselineProfile', 'tooling'],
  ['detektPlugins', 'tooling'],
  ['wearApp', 'other'],
  ['compile', 'implementation'], // pre-Gradle 7 projects
  ['provided', 'compileOnly'],
  ['apk', 'runtimeOnly'],
];

const PREFIX_SCOPES: [string, Scope][] = [
  ['androidTest', 'androidTest'],
  ['testFixtures', 'testFixtures'],
  ['unitTest', 'test'],
  ['test', 'test'],
  ['screenshotTest', 'test'],
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const uncap = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function scopeAndVariant(rest: string, kmp: boolean): Pick<ConfigInfo, 'scope' | 'variant' | 'sourceSet'> {
  if (!rest) return { scope: 'main' };
  const r = uncap(rest);
  if (kmp && /(Main|Test)$/.test(r)) {
    return { scope: /Test$/.test(r) ? 'test' : 'main', sourceSet: r };
  }
  for (const [prefix, scope] of PREFIX_SCOPES) {
    if (r === prefix) return { scope };
    if (r.startsWith(prefix) && /[A-Z]/.test(r.charAt(prefix.length))) return { scope, variant: uncap(r.slice(prefix.length)) };
  }
  // `debugAndroidTestImplementation`, `demoUnitTest…`
  for (const [suffix, scope] of PREFIX_SCOPES) {
    if (r.endsWith(cap(suffix)) && r.length > suffix.length) return { scope, variant: r.slice(0, -suffix.length) };
  }
  return { scope: 'main', variant: r };
}

export function parseConfiguration(name: string, kmp = false): ConfigInfo {
  // ksp/kapt put the variant after the base: kspTest, kspAndroidTest, kspDebug, kspCommonMainMetadata.
  const proc = /^(ksp|kapt)([A-Z]\w*)$/.exec(name);
  if (proc) {
    const rest = proc[2]!.replace(/Metadata$/, '');
    return { base: proc[1]!, category: 'processor', ...scopeAndVariant(rest, kmp || /Main$/.test(rest)) };
  }
  for (const [base, category] of BASES) {
    if (name === base) return { base, category, scope: 'main' };
    if (name.endsWith(cap(base)) && name.length > base.length) {
      return { base, category, ...scopeAndVariant(name.slice(0, -base.length), kmp) };
    }
  }
  return { base: name, category: 'other', scope: 'main' };
}

/**
 * Splits a variant such as `freeDebug` into the names it is made of, using the flavors and build
 * types the module declares. Unknown parts are kept as camel-case words.
 */
export function variantTokens(variant: string, known: Iterable<string>): string[] {
  const names = [...new Set(known)].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  let rest = variant;
  outer: while (rest) {
    for (const n of names) {
      if (rest.toLowerCase().startsWith(n.toLowerCase()) && (rest.length === n.length || /[A-Z]/.test(rest.charAt(n.length)))) {
        out.push(n);
        rest = uncap(rest.slice(n.length));
        continue outer;
      }
    }
    const m = /^[a-z0-9]+|^[A-Z][a-z0-9]*/.exec(rest);
    const word = m ? m[0] : rest;
    out.push(uncap(word));
    rest = uncap(rest.slice(word.length));
  }
  return out;
}
