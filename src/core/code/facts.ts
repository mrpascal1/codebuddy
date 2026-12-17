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
}
