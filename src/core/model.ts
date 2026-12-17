import type { CodeModel } from './code/model';
import type { DiModel } from './di/model';
import type { ConfigInfo } from './gradle/config';

/** Where a fact was read from. `line` is 1-based; `text` is the statement, whitespace collapsed. */
export interface Evidence {
  file: string;
  line: number;
  text: string;
}

/** One step explaining how a dependency reached a module when it was not written in its own build file. */
export interface ViaStep {
  kind: 'convention' | 'script' | 'allprojects' | 'subprojects' | 'bundle' | 'substitution';
  /** Plugin id, script path, bundle alias or substituted coordinate. */
  name: string;
  /** Where that step happens, e.g. the `alias(libs.plugins.x)` line that applied a convention plugin. */
  evidence?: Evidence;
}

export type Confidence = 'exact' | 'inferred';

export type ModuleKind =
  | 'app'
  | 'android-library'
  | 'dynamic-feature'
  | 'android-test'
  | 'kmp'
  | 'jvm'
  | 'root'
  | 'unknown';

export interface AppliedPlugin {
  id: string;
  /** Set when a convention plugin or script applied it rather than the module's own build file. */
  via?: ViaStep[];
  evidence: Evidence;
  confidence: Confidence;
}

export interface Module {
  /** Unique id: the Gradle path for the main build (`:core:data`), `<build>|<path>` for included builds. */
  id: string;
  /** Included build name, '' for the main build. */
  build: string;
  path: string;
  /** Last path segment, the Gradle project name. */
  name: string;
  /** Directory relative to the opened folder ('' for the root). */
  dir: string;
  buildFile?: string;
  kind: ModuleKind;
  plugins: AppliedPlugin[];
  namespace?: string;
  group?: string;
  buildTypes: string[];
  flavors: { name: string; dimension?: string }[];
  kmpTargets: string[];
  sourceSets: string[];
  /** Where it was declared, e.g. the `include(":x")` line. */
  declaredAt?: Evidence;
  /** True when found by looking for build files because settings could not be read statically. */
  discovered?: boolean;
}

export interface Library {
  /** `group:name` */
  id: string;
  group: string;
  name: string;
  /** Every version written for it, from catalogs or coordinates. */
  versions: string[];
  /** Catalog aliases that point at it, e.g. `libs.androidx.core.ktx`. */
  aliases: string[];
}

export type EdgeTarget = 'module' | 'library' | 'unresolved';

export interface DependencyEdge {
  id: string;
  /** Module id. */
  from: string;
  /** Module id, library id (`group:name`) or, when unresolved, the notation as written. */
  to: string;
  target: EdgeTarget;
  configuration: string;
  config: ConfigInfo;
  /** Variant split into flavor / build type names, e.g. `freeDebug` → ['free', 'debug']. */
  variantTokens?: string[];
  version?: string;
  platform?: boolean;
  testFixtures?: boolean;
  /** As written in the build file. */
  notation: string;
  evidence: Evidence;
  confidence: Confidence;
  /** Conditions it depends on, e.g. `if (project.hasProperty("x"))` or a `withPlugin` block. */
  conditions?: string[];
  via?: ViaStep[];
}

export interface ConventionPlugin {
  id: string;
  build: string;
  kind: 'precompiled-script' | 'binary';
  file: string;
  className?: string;
  /** Where it was registered (binary plugins). */
  registeredAt?: Evidence;
  /** Modules that apply it, directly or through another convention plugin. */
  appliedBy: string[];
}

export interface BuildInfo {
  /** '' for the main build. */
  name: string;
  dir: string;
  role: 'main' | 'included' | 'plugin' | 'buildSrc';
  settingsFile?: string;
  catalogs: { name: string; file: string }[];
  /** Typesafe project accessors (`projects.core.data`) enabled. */
  typesafeAccessors: boolean;
}

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  code:
    | 'unresolved-dependency'
    | 'missing-project'
    | 'unknown-catalog-alias'
    | 'dynamic-settings'
    | 'conditional-logic'
    | 'outside-folder'
    | 'convention-not-found'
    | 'script-not-found'
    | 'catalog-problem'
    | 'code-defined-variants'
    | 'unknown-plugin-alias'
    | 'no-settings'
    | 'undeclared-module-use'
    | 'possibly-unused-dependency'
    // Worked out from the model when it is shown (never stored in it):
    | 'module-cycle'
    | 'package-cycle'
    | 'di-missing-binding'
    | 'di-duplicate-binding'
    | 'di-scope-mismatch'
    | 'di-cycle'
    | 'di-unused-provider'
    | 'rule-violation'
    | 'highly-problematic-class';
  message: string;
  /** Modules the problem affects (the same finding is reported once, not once per module). */
  modules?: string[];
  evidence?: Evidence;
  /** Places in the other views to jump to. */
  links?: DiagnosticLink[];
  /** Architecture rule that was broken (rule-violation). */
  rule?: string;
}

/** A node in one of the graph views: `di` node ids (`b:3`, `c:hc:SingletonComponent`), `code` node ids (`p:…`, `c:12`), `module` ids. */
export interface DiagnosticLink {
  /** `quality`: id is a class-metrics unit index. */
  view: 'module' | 'code' | 'di' | 'quality';
  id: string;
  label: string;
}

export interface ProjectModel {
  name: string;
  builds: BuildInfo[];
  modules: Module[];
  libraries: Library[];
  edges: DependencyEdge[];
  conventions: ConventionPlugin[];
  diagnostics: Diagnostic[];
  /** Java/Kotlin class graph. Absent in snapshots saved before it existed. */
  code?: CodeModel;
  /** Dependency-injection graph (Dagger/Hilt, Koin). Absent in snapshots saved before it existed. */
  di?: DiModel;
  stats: {
    files: Record<string, number>;
    buildFilesRead: number;
    ms: number;
  };
}
