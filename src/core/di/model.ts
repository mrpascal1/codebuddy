/** The dependency-injection graph: containers (components, modules) and bindings (what is provided, what needs it). */

export type DiFramework = 'dagger' | 'koin';

export type ContainerKind =
  /** A Hilt component, built in (SingletonComponent…) or made with @DefineComponent. */
  | 'hilt-component'
  /** Dagger @Component / @Subcomponent. */
  | 'component'
  | 'subcomponent'
  /** Dagger or Hilt @Module. */
  | 'dagger-module'
  /** Koin `module { }` or Koin-annotated @Module class. */
  | 'koin-module'
  /** `scope<T> { }` inside a Koin module. */
  | 'koin-scope'
  /** `startKoin { }`, `koinApplication { }`, `@KoinApplication`. */
  | 'koin-app'
  /** Not a real container: Dagger @Inject classes without a scope, or Koin-annotated classes no module scans. */
  | 'unscoped';

export type ContainerLinkKind =
  /** Hilt component hierarchy and subcomponents: child → parent. */
  | 'child-of'
  /** Module → the component it is installed in (@InstallIn, @Component(modules = …)). */
  | 'installed-in'
  /** Module → module it includes. */
  | 'includes'
  /** @TestInstallIn module → the module it replaces. */
  | 'replaces'
  /** Component → component in its `dependencies`. */
  | 'depends-on'
  /** Koin application → module it loads. */
  | 'loads';

export interface ContainerLink {
  /** Container id. */
  to: string;
  kind: ContainerLinkKind;
  line?: number;
  text?: string;
}

export interface DiContainer {
  /**
   * `hc:<Name>` Hilt component, `dc:<class id>` Dagger component, `dm:<class id>` Dagger module,
   * `ka:<class id>` Koin annotated module, `kd:<file>:<line>` Koin DSL module, `<module id>|s:<type>` Koin scope,
   * `kp:<file>:<line>` Koin application, `u:dagger` / `u:koin` unscoped.
   */
  id: string;
  kind: ContainerKind;
  framework: DiFramework;
  name: string;
  fqn?: string;
  /** Index into CodeModel.classes. */
  class?: number;
  /** Index into CodeModel.files. */
  file?: number;
  line?: number;
  /** Gradle module id. */
  module?: string;
  /** Container it is drawn inside. */
  parent?: string;
  /** Scope annotations of a component, e.g. `Singleton`. */
  scopes?: string[];
  links: ContainerLink[];
  /** @TestInstallIn modules, test components. */
  test?: boolean;
  /** Koin @Configuration module (loaded by `startKoin<App>()` and @KoinApplication). */
  configuration?: boolean;
  /** Koin @ComponentScan packages. */
  scans?: string[];
}

export type BindingKind =
  | 'inject'
  | 'provides'
  | 'binds'
  | 'binds-instance'
  | 'multibinds'
  | 'optional'
  | 'assisted-inject'
  | 'assisted-factory'
  | 'hilt-viewmodel'
  | 'hilt-worker'
  | 'koin-single'
  | 'koin-factory'
  | 'koin-scoped'
  | 'koin-viewmodel'
  | 'koin-worker'
  | 'koin-fragment'
  /** Receives injections: @AndroidEntryPoint, @HiltAndroidApp, @EntryPoint, component provision and inject methods, Koin lookups. */
  | 'injection-site';

export interface DiNeed {
  /** Binding key: canonical type, `@qualifier` appended. */
  key: string;
  /** Short display type, e.g. `Map<String, ViewModel>`. */
  type: string;
  qualifier?: string;
  /** Asked for through `Provider<T>`, `Lazy<T>`… */
  wrapper?: string;
  /** Parameter, field or function it is for. */
  name?: string;
  line: number;
  text: string;
  /** Provider bindings that match. */
  targets: number[];
  /** Provided by the framework itself, e.g. `Hilt` for `@ApplicationContext Context`. */
  builtin?: string;
}

export interface DiBinding {
  kind: BindingKind;
  role: 'provider' | 'consumer';
  frameworks: DiFramework[];
  /** JSR-330 annotations whose framework was decided from neighbouring modules, not the module's own dependencies. */
  inferredFramework?: boolean;
  /** Provided key ('' for consumers). */
  key: string;
  /** Other keys it is also bound to (Koin `bind`, Koin annotation supertypes). */
  alsoKeys?: string[];
  /** Short display type, or the class name for consumers. */
  label: string;
  type: string;
  qualifier?: string;
  multibinding?: 'set' | 'map';
  /** Scope annotation or Koin lifetime, e.g. `Singleton`, `ViewModelScoped`. */
  scope?: string;
  container?: string;
  /** Class it is declared in (index into CodeModel.classes). */
  class?: number;
  /** Class of the provided type, when it is in the project. */
  provided?: number;
  /** Function or property that provides or receives it. */
  member?: string;
  file: number;
  line: number;
  text: string;
  needs: DiNeed[];
}

export interface DiModel {
  frameworks: DiFramework[];
  containers: DiContainer[];
  bindings: DiBinding[];
  stats: {
    providers: number;
    consumers: number;
    needs: number;
    /** Needs with no provider found in the project. */
    unresolved: number;
    ms: number;
  };
}
