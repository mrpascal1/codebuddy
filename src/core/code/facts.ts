/**
 * What one Java or Kotlin file says about itself, read from its syntax tree. Kept small: the tree is dropped
 * right after extraction so very large projects fit in memory.
 */
import type { DiFileFacts } from '@/core/di/facts';

export type Lang = 'java' | 'kotlin';

export type DeclKind = 'class' | 'interface' | 'enum' | 'annotation' | 'object' | 'record' | 'typealias' | 'file';

export interface DeclFacts {
  name: string;
  /** `package.Outer.Inner`; for a Kotlin file facade, `package.FileNameKt`. */
  fqn: string;
  kind: DeclKind;
  /** 1-based. */
  line: number;
  /** Index of the enclosing declaration, -1 at top level. */
  outer: number;
  /** As written, without `@` or arguments, e.g. `HiltViewModel`, `dagger.Module`. */
  annotations: string[];
}

/**
 * How a name was used:
 * - `extends` / `implements`: a supertype of a top-level declaration (Java keywords, Kotlin `Base()`);
 * - `supertype`: a Kotlin supertype without a constructor call, class or interface decided when resolved;
 * - `annotation`, `type` (a type position), `expr` (a capitalised name in code, e.g. `Foo()`, `Foo.bar()`);
 * - `call`: a lower-case function name that may be a top-level function or a static import.
 */
export type RefKind = 'extends' | 'implements' | 'supertype' | 'annotation' | 'type' | 'expr' | 'call';

export interface RefFacts {
  /** Index of the top-level declaration (or file facade) the use sits in; nested classes fold into it. */
  owner: number;
  /** As written; dotted when qualified (`Outer.Inner`, `com.x.Foo`). */
  name: string;
  kind: RefKind;
  /** First line it was used on. */
  line: number;
  /** How many times the same owner used the same name the same way. */
  count: number;
  /** Nested declarations (indices) the use sits in, when not the top-level owner itself (for class metrics). */
  inner?: number[];
}

export interface ImportFacts {
  /** Full imported name without `.*`. */
  name: string;
  alias?: string;
  wildcard: boolean;
  /** Java `import static`. */
  isStatic?: boolean;
  line: number;
}

export interface FileFacts {
  path: string;
  lang: Lang;
  package: string;
  imports: ImportFacts[];
  decls: DeclFacts[];
  refs: RefFacts[];
  /** Kotlin top-level functions and properties, all owned by the file facade declaration. */
  topLevel: string[];
  /** Source text of every line a ref points at, whitespace collapsed (for evidence). */
  lines: Record<number, string>;
  /** Non-blank lines. */
  loc: number;
  /** The parser had to recover from syntax errors; facts may be incomplete. */
  hasErrors: boolean;
  /** Dependency-injection facts, when the file has any. */
  di?: DiFileFacts;
  /** Size and complexity per declaration, same order as `decls`. */
  quality?: DeclQuality[];
}

/** One method (Java method, Kotlin function) as measured for class metrics. */
export interface MethodQuality {
  name: string;
  /** 1-based line of the name. */
  line: number;
  /** Non-blank, non-comment lines. */
  loc: number;
  /** Cyclomatic complexity: 1 + decision points. */
  cc: number;
  /** Deepest nesting of control structures. */
  depth: number;
  params: number;
  /** Java `static` or a Kotlin companion-object member. */
  static?: true;
  /** Overrides a supertype method (`override`, `@Override`). */
  override?: true;
}

/** A supertype as written. `extends`: true for a class (Java `extends`, Kotlin `Base()`), false for an interface, undefined when Kotlin doesn't say. */
export interface SuperFact {
  name: string;
  extends?: boolean;
}

/**
 * Class metrics measured from the syntax tree. Fields are Java fields and Kotlin properties (primary-constructor
 * `val`/`var` included); methods are declared functions (constructors, init blocks and accessors are not, but their
 * branches add to `wmc`). A Kotlin companion object is folded into its outer class as static members (`companion`).
 */
export interface DeclQuality {
  /** 1-based last line of the declaration. */
  endLine: number;
  /** Non-blank, non-comment lines (for a file facade: of its top-level functions and properties). */
  loc: number;
  /** Fields, static ones included. */
  nof: number;
  nosf: number;
  /** Methods, static ones included. */
  nom: number;
  nosm: number;
  /** Methods that override a supertype's. */
  norm: number;
  /** Sum of the methods' cyclomatic complexity plus decisions in constructors, initialisers and accessors. */
  wmc: number;
  maxCc: number;
  /** Methods plus distinct names of other methods they call (approximate: no type resolution). */
  rfc: number;
  /** Groups of methods that share no field and don't call each other; undefined when not meaningful. */
  lcom4?: number;
  supers: SuperFact[];
  methods: MethodQuality[];
  /** A Kotlin companion object: already folded into the outer declaration, no row of its own. */
  companion?: true;
}
