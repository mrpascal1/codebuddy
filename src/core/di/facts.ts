/**
 * What one Java or Kotlin file says about dependency injection, read from its syntax tree next to the code facts.
 * Names are kept as written; the resolver turns them into binding keys using the file's imports.
 */

/** A type as written, e.g. `Map<String, Provider<ViewModel>>`; nullability and variance are dropped, `*` is a star. */
export interface DiType {
  name: string;
  args?: DiType[];
}

export interface DiArg {
  /** Named argument (`modules = [...]`), absent for positional ones. */
  name?: string;
  /** Classes named as `Foo::class` / `Foo.class`, as written. */
  classes?: string[];
  strings?: string[];
  /** The argument, whitespace collapsed (for qualifier values such as `IO` or `Dispatchers.IO`). */
  text: string;
}

export interface DiAnn {
  /** As written without `@`, e.g. `InstallIn`, `dagger.Module`, `Component.Factory`. */
  name: string;
  args?: DiArg[];
}

export interface DiParam {
  name: string;
  line?: number;
  type?: DiType;
  anns?: DiAnn[];
  /** A Koin lookup used as the default value, e.g. `viewModel: FooViewModel = koinViewModel()`. */
  get?: KoinGet;
}

export interface DiCtor {
  line: number;
  anns?: DiAnn[];
  params: DiParam[];
}

export interface DiMember {
  kind: 'fun' | 'prop';
  name: string;
  line: number;
  anns?: DiAnn[];
  params?: DiParam[];
  /** Return type of a function, type of a property. */
  type?: DiType;
  /** No body: interface or abstract function. */
  abstract?: boolean;
  /** `val x: Foo by inject()` and similar Koin lookups. */
  get?: KoinGet;
}

export interface DiClassFacts {
  /** Index into FileFacts.decls. */
  decl: number;
  anns?: DiAnn[];
  /** Supertypes as written (`BaseActivity`, `ViewModel`). */
  supertypes?: string[];
  /** Primary and secondary (Kotlin) or declared (Java) constructors that take parameters or carry annotations. */
  ctors?: DiCtor[];
  members?: DiMember[];
  abstract?: boolean;
}

/** A Koin lookup: `get()`, `get<Foo>(named("x"))`, `inject()`, `koinViewModel()`, `by viewModel()`… */
export interface KoinGet {
  fn: string;
  type?: DiType;
  qualifier?: string;
  line: number;
}

export type KoinDefKind = 'single' | 'factory' | 'scoped' | 'viewModel' | 'worker' | 'fragment';

/** One definition in a Koin `module { }`. */
export interface KoinDef {
  kind: KoinDefKind;
  line: number;
  /** Type argument, `single<Repo> { … }`. */
  type?: DiType;
  /** Class built: `singleOf(::Impl)`, `single<Impl>()` (compiler plugin), or the `Impl(…)` call the lambda ends with. */
  ctor?: string;
  /** Positional arguments of that call: the Koin lookup passed, or null for anything else. */
  args?: (KoinGet | null)[];
  /** Named arguments of that call that are Koin lookups. */
  named?: Record<string, KoinGet>;
  /** The constructor's parameters are all looked up (`singleOf(::Impl)`, `single<Impl>()`). */
  allParams?: boolean;
  /** Other lookups in the lambda. */
  gets: KoinGet[];
  /** Extra types it is bound to (`bind Foo::class`, `bind<Foo>()`). */
  binds: string[];
  qualifier?: string;
  /** Type of the enclosing `scope<T> { }`, or its qualifier. */
  scope?: string;
}

export interface KoinModuleFacts {
  /** Property or function it is assigned to, or `module@<line>` when it has no name. */
  name: string;
  line: number;
  /** Index into FileFacts.decls of the declaration it sits in (the file facade for top-level ones). */
  owner: number;
  defs: KoinDef[];
  /** Other modules it includes, as written. */
  includes: string[];
}

/** `startKoin { modules(a, b) }`, `koinApplication { }`, `loadKoinModules(x)`. */
export interface KoinStartFacts {
  line: number;
  owner: number;
  modules: string[];
  /** `startKoin<App>()` from the Koin compiler plugin: loads every @Configuration module. */
  configuration?: boolean;
}

/** A Koin lookup outside a module, in a class or function. */
export interface KoinUse {
  owner: number;
  get: KoinGet;
  /** Property or parameter receiving it. */
  target?: string;
}

export interface DiFileFacts {
  classes: DiClassFacts[];
  koinModules?: KoinModuleFacts[];
  koinStarts?: KoinStartFacts[];
  koinUses?: KoinUse[];
  /** Source text of each line an item points at, whitespace collapsed. */
  lines: Record<number, string>;
}
