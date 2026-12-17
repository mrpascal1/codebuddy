import type { ConfigCategory, Scope } from '@/core/gradle/config';
import type { DependencyEdge, Module, ProjectModel } from '@/core/model';

/** What the module graph shows. Kept in the JSON snapshot so a saved analysis reopens the same way. */
export interface GraphFilter {
  scopes: Scope[];
  /** Build type to show, or undefined for all. */
  buildType?: string;
  /** Product flavor to show, or undefined for all. */
  flavor?: string;
  /** Show modules of plugin builds and buildSrc. */
  showBuildLogic: boolean;
  /** Show dependencies that sit under conditions we could not evaluate. */
  showInferred: boolean;
  /** Code view: draw packages from outside the project (libraries, JDK, Android) that the code uses. */
  showExternal: boolean;
  /** DI view: draw types Hilt, Dagger or Koin provide themselves (e.g. `@ApplicationContext Context`). */
  showDiBuiltins: boolean;
  /** Module and Code views: draw the arrows that form cycles in red. */
  showCycles: boolean;
}

export const DEFAULT_FILTER: GraphFilter = { scopes: ['main'], showBuildLogic: false, showInferred: true, showExternal: false, showDiBuiltins: false, showCycles: true };

export const SCOPE_LABEL: Record<Scope, string> = {
  main: 'Production code',
  test: 'Unit tests',
  androidTest: 'Instrumented tests',
  testFixtures: 'Test fixtures',
  other: 'Other',
};

/** Strongest category first: decides how an aggregated module→module link is drawn. */
const CATEGORY_RANK: ConfigCategory[] = ['api', 'implementation', 'compileOnly', 'runtimeOnly', 'processor', 'tooling', 'other'];

/** One drawn arrow between two modules, standing for every declaration between them. */
export interface ModuleLink {
  id: string;
  from: string;
  to: string;
  edges: DependencyEdge[];
  category: ConfigCategory;
  /** Only test-scope declarations. */
  testOnly: boolean;
  /** Every declaration is inferred. */
  inferred: boolean;
}

export interface VariantChoices {
  buildTypes: string[];
  flavors: string[];
}

/** Build types and flavors present in the project, including flavors only seen in configuration names. */
export function variantChoices(model: ProjectModel): VariantChoices {
  const buildTypes = new Set<string>();
  const flavors = new Set<string>();
  for (const m of model.modules) {
    m.buildTypes.forEach((b) => buildTypes.add(b));
    m.flavors.forEach((f) => flavors.add(f.name));
  }
  for (const e of model.edges) for (const t of e.variantTokens ?? []) if (!buildTypes.has(t)) flavors.add(t);
  return { buildTypes: [...buildTypes].sort(), flavors: [...flavors].sort() };
}

/** Plugin builds and buildSrc hold build logic, not app code. */
export function buildLogicIds(model: ProjectModel): Set<string> {
  const roles = new Map(model.builds.map((b) => [b.name, b.role]));
  return new Set(model.modules.filter((m) => roles.get(m.build) === 'plugin' || roles.get(m.build) === 'buildSrc').map((m) => m.id));
}

export function edgeVisible(e: DependencyEdge, f: GraphFilter, choices: VariantChoices): boolean {
  if (!f.scopes.includes(e.config.scope)) return false;
  if (!f.showInferred && e.confidence === 'inferred') return false;
  for (const t of e.variantTokens ?? []) {
    const isBuildType = choices.buildTypes.includes(t);
    if (isBuildType && f.buildType && t !== f.buildType) return false;
    if (!isBuildType && f.flavor && t !== f.flavor) return false;
  }
  return true;
}

export interface ModuleGraphView {
  modules: Module[];
  links: ModuleLink[];
}

/**
 * Modules and aggregated links for the module graph. With `focus`, keeps only modules within
 * `depth` steps of the focused module (following dependencies, dependents, or both).
 */
export function moduleGraph(
  model: ProjectModel,
  f: GraphFilter,
  focus?: { id: string; depth: number; direction: 'both' | 'dependencies' | 'dependents' },
  /** Only these modules (e.g. the members of one cycle). */
  only?: ReadonlySet<string>,
): ModuleGraphView {
  const choices = variantChoices(model);
  const hidden = f.showBuildLogic ? new Set<string>() : buildLogicIds(model);
  const byPair = new Map<string, ModuleLink>();
  for (const e of model.edges) {
    if (e.target !== 'module' || hidden.has(e.from) || hidden.has(e.to) || e.from === e.to) continue;
    if (!edgeVisible(e, f, choices)) continue;
    const key = `${e.from}\u0000${e.to}`;
    let link = byPair.get(key);
    if (!link) {
      link = { id: `l:${e.from}->${e.to}`, from: e.from, to: e.to, edges: [], category: 'other', testOnly: true, inferred: true };
      byPair.set(key, link);
    }
    link.edges.push(e);
    if (CATEGORY_RANK.indexOf(e.config.category) < CATEGORY_RANK.indexOf(link.category) || link.edges.length === 1) link.category = e.config.category;
    if (e.config.scope === 'main') link.testOnly = false;
    if (e.confidence === 'exact') link.inferred = false;
  }
  let links = [...byPair.values()];
  const connected = new Set(links.flatMap((l) => [l.from, l.to]));
  // The root project usually only declares plugins; hide it unless something links to it.
  let modules = model.modules.filter((m) => !hidden.has(m.id) && !(m.kind === 'root' && !connected.has(m.id)));

  if (focus && modules.some((m) => m.id === focus.id)) {
    const keep = new Set([focus.id]);
    let frontier = [focus.id];
    for (let d = 0; d < focus.depth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const l of links) {
          if (focus.direction !== 'dependents' && l.from === id && !keep.has(l.to)) next.push(l.to);
          if (focus.direction !== 'dependencies' && l.to === id && !keep.has(l.from)) next.push(l.from);
        }
      }
      next.forEach((n) => keep.add(n));
      frontier = next;
    }
    modules = modules.filter((m) => keep.has(m.id));
    links = links.filter((l) => keep.has(l.from) && keep.has(l.to));
  }
  if (only) {
    modules = modules.filter((m) => only.has(m.id));
    links = links.filter((l) => only.has(l.from) && only.has(l.to));
  }
  return { modules, links };
}

/** Edges leaving / entering a module, for the inspector (all edges, unfiltered by scope, sorted). */
export function edgesOf(model: ProjectModel, id: string) {
  const out = model.edges.filter((e) => e.from === id);
  return {
    modules: out.filter((e) => e.target === 'module'),
    libraries: out.filter((e) => e.target === 'library'),
    unresolved: out.filter((e) => e.target === 'unresolved'),
    dependents: model.edges.filter((e) => e.to === id && e.target === 'module'),
  };
}

/** Which modules use each library, with how. */
export function libraryUsage(model: ProjectModel): Map<string, DependencyEdge[]> {
  const map = new Map<string, DependencyEdge[]>();
  for (const e of model.edges) {
    if (e.target !== 'library') continue;
    const arr = map.get(e.to) ?? [];
    arr.push(e);
    map.set(e.to, arr);
  }
  return map;
}
