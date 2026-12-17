import type { Scope } from '@/core/gradle/config';
import type { DeclKind, Lang, MethodQuality } from './facts';

/** One Java or Kotlin file in the code graph. */
export interface CodeFile {
  path: string;
  /** Module id the file belongs to (longest matching module folder). */
  module: string;
  /** `main`, `test`, `debug`, `commonMain`… taken from `src/<set>/`. */
  sourceSet: string;
  scope: Scope;
  /** Flavor / build type names the source set is limited to, e.g. `src/freeDebug` → ['free', 'debug']. */
  variant?: string[];
  lang: Lang;
  package: string;
  loc: number;
  hasErrors?: boolean;
}

/** `generated`: R and BuildConfig, which the Android build makes for every namespaced module. */
export type ClassKind = DeclKind | 'generated';

/** A top-level declaration (nested ones fold into it), or a Kotlin file's top-level functions and properties. */
export interface CodeClass {
  /** Unique id: the fully-qualified name, suffixed `#2`, `#3`… when several files declare the same one. */
  id: string;
  name: string;
  fqn: string;
  kind: ClassKind;
  /** Index into CodeModel.files; -1 for generated classes. */
  file: number;
  line: number;
  module: string;
  package: string;
  annotations: string[];
  /** Simple names of nested declarations. */
  nested: string[];
  /** Classes used from outside the project, by package ('' when the package can't be told). */
  external: ExternalUse[];
}

export interface ExternalUse {
  package: string;
  names: string[];
}

export type CodeEdgeKind = 'extends' | 'implements' | 'annotation' | 'uses';

/** Every reference from one class to another, merged. */
export interface CodeEdge {
  /** Index into CodeModel.classes. */
  from: number;
  to: number;
  kinds: CodeEdgeKind[];
  /** Number of written references. */
  count: number;
  /** First reference, in the `from` class's file. */
  line: number;
  text: string;
  /** The name matched more than one class (e.g. the same class in two flavors); each gets an inferred edge. */
  inferred?: boolean;
}

/**
 * Size and complexity of one class (top-level or nested) or Kotlin file facade, measured when the file was parsed.
 * Coupling, inheritance depth and levels are worked out from these and the class graph when the model is opened.
 */
export interface QualityUnit {
  /** Index into CodeModel.classes of the top-level class it is (or sits in). */
  cls: number;
  /** `Outer.Inner` for nested classes, else the class name. */
  name: string;
  /** Unit index of the enclosing class, -1 at top level. */
  parent: number;
  kind: DeclKind;
  line: number;
  endLine: number;
  loc: number;
  nof: number;
  nosf: number;
  nom: number;
  nosm: number;
  norm: number;
  wmc: number;
  maxCc: number;
  rfc: number;
  lcom4?: number;
  methods: MethodQuality[];
  /** In-project superclass (unit index). */
  superClass?: number;
  /** In-project interfaces it implements or extends (unit indices). */
  interfaces?: number[];
  /** Extends a class from outside the project (its depth there is unknown). */
  extExtends?: true;
  /** Nested units only: classes (CodeModel.classes indices) it uses itself. */
  uses?: number[];
  /** Nested units only: distinct outside classes it uses. */
  libUses?: number;
}

export interface CodeModel {
  files: CodeFile[];
  classes: CodeClass[];
  edges: CodeEdge[];
  /** Class metrics; missing in analyses saved before they existed. */
  quality?: QualityUnit[];
  stats: {
    /** Files whose syntax had errors (facts may be incomplete). */
    filesWithErrors: number;
    references: number;
    /** References that matched a class in the project. */
    resolved: number;
    external: number;
    parseMs: number;
    resolveMs: number;
  };
}
