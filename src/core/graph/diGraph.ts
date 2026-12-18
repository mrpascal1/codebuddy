import type { BindingKind, ContainerKind, DiBinding, DiContainer, DiFramework, DiModel } from '@/core/di/model';
import type { ProjectModel } from '@/core/model';
import { fileVisible, type FocusSpec } from './codeGraph';
import { buildLogicIds, variantChoices, type GraphFilter } from './moduleGraph';

export type DiLevel = 'containers' | 'bindings';

/** Most nodes the Bindings level draws at once; above it the view asks to narrow down. */
export const DI_NODE_CAP = 2000;

export type DiNodeType = 'container' | 'binding' | 'missing' | 'builtin';

/** What a binding does, for its colour and the legend. */
export type BindingCategory = 'constructor' | 'module' | 'android' | 'assisted' | 'site' | 'missing' | 'builtin';

export interface DiNode {
  /** `c:<container id>`, `b:<binding index>`, `m:<key>` (no provider found), `n:<framework>:<key>` (built in). */
  id: string;
  type: DiNodeType;
  label: string;
  /** Container kind or binding category, for colour and shape. */
  category: ContainerKind | BindingCategory;
  framework?: DiFramework;
  /** Container the node is drawn in (bindings), or the container it is (containers). */
  container?: string;
  binding?: number;
  key?: string;
}

export type DiLinkKind = 'needs' | 'child-of' | 'installed-in' | 'includes' | 'replaces' | 'depends-on' | 'loads';

/** One drawn arrow. */
export interface DiLink {
  id: string;
  from: string;
  to: string;
  kinds: DiLinkKind[];
  /** Needs it stands for: [binding index, need index]. */
  needs: [number, number][];
  /** Some need matched several providers (e.g. one per flavor) and none is the obvious one. */
  inferred: boolean;
}

export interface DiGroup {
  id: string;
  label: string;
  parent?: string;
  kind: ContainerKind | 'missing' | 'builtin' | 'framework';
}

export interface DiGraphView {
  nodes: DiNode[];
  links: DiLink[];
  groups: DiGroup[];
  tooLarge?: number;
}

export const containerNodeId = (id: string) => `c:${id}`;
export const bindingNodeId = (i: number) => `b:${i}`;
export const containerGroupId = (id: string) => `g:${id}`;

export function bindingCategory(kind: BindingKind): BindingCategory {
  switch (kind) {
    case 'inject':
    case 'koin-single':
    case 'koin-factory':
    case 'koin-scoped':
      return 'constructor';
    case 'provides':
    case 'binds':
    case 'binds-instance':
    case 'multibinds':
    case 'optional':
      return 'module';
    case 'hilt-viewmodel':
    case 'hilt-worker':
    case 'koin-viewmodel':
    case 'koin-worker':
    case 'koin-fragment':
      return 'android';
    case 'assisted-inject':
    case 'assisted-factory':
      return 'assisted';
    case 'injection-site':
      return 'site';
  }
}

/** Precomputed lookups for one DI model. */
export interface DiIndex {
  di: DiModel;
  container: Map<string, DiContainer>;
  /** Container id → child container ids. */
  children: Map<string, string[]>;
  /** Container id → binding indices directly in it. */
  bindingsIn: Map<string, number[]>;
  /** Binding index → [consumer binding, need index] that resolved to it. */
  neededBy: [number, number][][];
  /** Code class index → binding indices declared in or providing it. */
  bindingsOfClass: Map<number, number[]>;
}

const indexCache = new WeakMap<DiModel, DiIndex>();

export function diIndex(model: ProjectModel): DiIndex | undefined {
  const di = model.di;
  if (!di) return undefined;
  let idx = indexCache.get(di);
  if (idx) return idx;
  const container = new Map(di.containers.map((c) => [c.id, c]));
  const children = new Map<string, string[]>();
  for (const c of di.containers) if (c.parent) (children.get(c.parent) ?? children.set(c.parent, []).get(c.parent)!).push(c.id);
  const bindingsIn = new Map<string, number[]>();
  const neededBy: [number, number][][] = di.bindings.map(() => []);
  const bindingsOfClass = new Map<number, number[]>();
  di.bindings.forEach((b, i) => {
    if (b.container) (bindingsIn.get(b.container) ?? bindingsIn.set(b.container, []).get(b.container)!).push(i);
    b.needs.forEach((n, ni) => n.targets.forEach((t) => neededBy[t]!.push([i, ni])));
    for (const ci of new Set([b.class, b.provided])) if (ci !== undefined) (bindingsOfClass.get(ci) ?? bindingsOfClass.set(ci, []).get(ci)!).push(i);
  });
  idx = { di, container, children, bindingsIn, neededBy, bindingsOfClass };
  indexCache.set(di, idx);
  return idx;
}

/** Bindings and containers shown under the filter (source sets, flavor, build type). */
const visCache = new WeakMap<ProjectModel, { f: GraphFilter; v: DiVisibility }>();
type DiVisibility = { bindings: ReadonlySet<number>; containers: ReadonlySet<string> };

/**
 * The bindings and containers the filter shows. The last answer per model is kept: the DI tab, its tree, its counts
 * and the inspectors all ask for the same filter, and on 50k classes each answer takes tens of milliseconds.
 */
export function diVisibility(model: ProjectModel, f: GraphFilter): DiVisibility {
  const hit = visCache.get(model);
  if (hit && hit.f === f) return hit.v;
  const v = computeDiVisibility(model, f);
  visCache.set(model, { f, v });
  return v;
}

function computeDiVisibility(model: ProjectModel, f: GraphFilter): DiVisibility {
  const di = model.di;
  const code = model.code;
  const bindings = new Set<number>();
  const containers = new Set<string>();
  if (!di || !code) return { bindings, containers };
  const idx = diIndex(model)!;
  const choices = variantChoices(model);
  const hidden = f.showBuildLogic ? new Set<string>() : buildLogicIds(model);
  const fileOk = new Map<number, boolean>();
  const ok = (fi: number) => {
    let v = fileOk.get(fi);
    if (v === undefined) fileOk.set(fi, (v = fileVisible(code.files[fi]!, f, choices, hidden)));
    return v;
  };
  // @TestInstallIn modules only replace bindings in tests, wherever their file lives (often src/main of a testing module).
  const testShown = f.scopes.some((s) => s === 'test' || s === 'androidTest' || s === 'testFixtures');
  const testOnly = (id: string | undefined) => !testShown && !!id && !!idx.container.get(id)?.test;
  di.bindings.forEach((b, i) => ok(b.file) && !testOnly(b.container) && bindings.add(i));
  const addWithParents = (id: string | undefined) => {
    for (let cur = id; cur && !containers.has(cur); cur = idx.container.get(cur)?.parent) containers.add(cur);
  };
  for (const c of di.containers) if (c.file !== undefined && ok(c.file) && !testOnly(c.id)) addWithParents(c.id);
  for (const i of bindings) addWithParents(di.bindings[i]!.container);
  // Framework containers (Hilt components) that visible modules are installed in.
  for (const c of di.containers) {
    if (!containers.has(c.id) || c.file === undefined) continue;
    for (const l of c.links) if (l.kind !== 'replaces' && idx.container.get(l.to)?.file === undefined) addWithParents(l.to);
  }
  return { bindings, containers };
}

export interface DiScope {
  container: string;
}

/** Counts for the level switch. */
export function diLevelCounts(model: ProjectModel, f: GraphFilter): Record<DiLevel, number> {
  const v = diVisibility(model, f);
  return { containers: v.containers.size, bindings: v.bindings.size };
}

const qualified = (b: { label: string; qualifier?: string }) => (b.qualifier ? `${b.label} @${b.qualifier}` : b.label);

/**
 * Nodes, links and groups for one level of the DI view. Containers: components and modules linked by how they are
 * declared and by what their bindings need from each other. Bindings: each provided type and injection site, drawn
 * inside its container, linked to the bindings that provide what it needs.
 */
export function diGraph(model: ProjectModel, f: GraphFilter, level: DiLevel, scope?: DiScope, focus?: FocusSpec): DiGraphView {
  const idx = diIndex(model);
  if (!idx) return { nodes: [], links: [], groups: [] };
  const vis = diVisibility(model, f);
  return level === 'containers' ? containerLevel(idx, vis, focus) : bindingLevel(idx, vis, f, scope, focus);
}

function containerLevel(idx: DiIndex, vis: ReturnType<typeof diVisibility>, focus?: FocusSpec): DiGraphView {
  const { di } = idx;
  const nodes = new Map<string, DiNode>();
  for (const c of di.containers) {
    if (!vis.containers.has(c.id)) continue;
    if (c.kind === 'unscoped' && !(idx.bindingsIn.get(c.id) ?? []).some((b) => vis.bindings.has(b))) continue;
    nodes.set(containerNodeId(c.id), { id: containerNodeId(c.id), type: 'container', label: c.name, category: c.kind, framework: c.framework, container: c.id });
  }
  const links = new Map<string, DiLink>();
  const linkOf = (from: string, to: string) => {
    const id = `${from}->${to}`;
    let l = links.get(id);
    if (!l) links.set(id, (l = { id, from, to, kinds: [], needs: [], inferred: false }));
    return l;
  };
  for (const c of di.containers) {
    const from = containerNodeId(c.id);
    if (!nodes.has(from)) continue;
    for (const l of c.links) {
      const to = containerNodeId(l.to);
      if (!nodes.has(to)) continue;
      const link = linkOf(from, to);
      if (!link.kinds.includes(l.kind)) link.kinds.push(l.kind);
    }
  }
  for (const bi of vis.bindings) {
    const b = di.bindings[bi]!;
    if (!b.container) continue;
    const from = containerNodeId(b.container);
    if (!nodes.has(from)) continue;
    b.needs.forEach((n, ni) => {
      const targets = n.targets.filter((t) => vis.bindings.has(t));
      for (const t of targets) {
        const tc = di.bindings[t]!.container;
        if (!tc || tc === b.container) continue;
        const to = containerNodeId(tc);
        if (!nodes.has(to)) continue;
        const link = linkOf(from, to);
        if (!link.kinds.includes('needs')) link.kinds.push('needs');
        link.needs.push([bi, ni]);
      }
    });
  }
  let nodeList = [...nodes.values()];
  let linkList = [...links.values()];
  if (focus && nodes.has(focus.id)) ({ nodeList, linkList } = focusOn(nodeList, linkList, focus));
  const fws = new Set(nodeList.map((n) => n.framework));
  const groups: DiGroup[] = [];
  if (fws.size > 1) {
    groups.push({ id: 'g:fw:dagger', label: 'Dagger / Hilt', kind: 'framework' }, { id: 'g:fw:koin', label: 'Koin', kind: 'framework' });
  }
  return { nodes: nodeList, links: linkList, groups };
}

function bindingLevel(idx: DiIndex, vis: ReturnType<typeof diVisibility>, f: GraphFilter, scope?: DiScope, focus?: FocusSpec): DiGraphView {
  const { di } = idx;
  const nodes = new Map<string, DiNode>();
  for (const bi of vis.bindings) {
    const b = di.bindings[bi]!;
    const id = bindingNodeId(bi);
    nodes.set(id, { id, type: 'binding', label: qualified(b), category: bindingCategory(b.kind), framework: b.frameworks[0], container: b.container, binding: bi, key: b.key });
  }
  // Without a scope or focus every node is drawn: when there are too many, count them (missing and framework types
  // included) without building the links.
  if (!scope && !(focus && nodes.has(focus.id)) && vis.bindings.size > DI_NODE_CAP) {
    const extra = new Set<string>();
    for (const bi of vis.bindings)
      for (const n of di.bindings[bi]!.needs) {
        if (n.targets.some((t) => vis.bindings.has(t))) continue;
        if (n.builtin) {
          if (f.showDiBuiltins) extra.add(`n:${n.builtin}:${n.key}`);
        } else extra.add(`m:${n.key}`);
      }
    return { nodes: [], links: [], groups: [], tooLarge: nodes.size + extra.size };
  }

  const links = new Map<string, DiLink>();
  for (const bi of vis.bindings) {
    const b = di.bindings[bi]!;
    const from = bindingNodeId(bi);
    b.needs.forEach((n, ni) => {
      const targets = n.targets.filter((t) => vis.bindings.has(t));
      let to: string[];
      if (targets.length) to = targets.map(bindingNodeId);
      else if (n.builtin) {
        if (!f.showDiBuiltins) return;
        const id = `n:${n.builtin}:${n.key}`;
        if (!nodes.has(id)) nodes.set(id, { id, type: 'builtin', label: n.qualifier ? `${n.type} @${n.qualifier}` : n.type, category: 'builtin', key: n.key, container: `builtin:${n.builtin}` });
        to = [id];
      } else {
        const id = `m:${n.key}`;
        if (!nodes.has(id)) nodes.set(id, { id, type: 'missing', label: n.qualifier ? `${n.type} @${n.qualifier}` : n.type, category: 'missing', key: n.key, container: 'missing' });
        to = [id];
      }
      for (const t of to) {
        if (t === from) continue;
        const id = `${from}->${t}`;
        let l = links.get(id);
        if (!l) links.set(id, (l = { id, from, to: t, kinds: ['needs'], needs: [], inferred: false }));
        l.needs.push([bi, ni]);
        if (to.length > 1) l.inferred = true;
      }
    });
  }

  let nodeList = [...nodes.values()];
  let linkList = [...links.values()];
  if (focus && nodes.has(focus.id)) {
    ({ nodeList, linkList } = focusOn(nodeList, linkList, focus));
  } else if (scope) {
    const inside = new Set<string>([scope.container]);
    const stack = [scope.container];
    while (stack.length) for (const ch of idx.children.get(stack.pop()!) ?? []) if (!inside.has(ch)) (inside.add(ch), stack.push(ch));
    const keep = new Set(nodeList.filter((n) => n.type === 'binding' && n.container && inside.has(n.container)).map((n) => n.id));
    // One step out: what the bindings inside need, and what needs them.
    for (const l of linkList) {
      if (keep.has(l.from) && !keep.has(l.to)) keep.add(l.to);
    }
    for (const l of linkList) if (keep.has(l.to) && nodes.get(l.to)?.type === 'binding' && inside.has(nodes.get(l.to)!.container ?? '')) keep.add(l.from);
    nodeList = nodeList.filter((n) => keep.has(n.id));
    linkList = linkList.filter((l) => keep.has(l.from) && keep.has(l.to));
  }
  const drawable = nodeList.length;
  if (drawable > DI_NODE_CAP) return { nodes: [], links: [], groups: [], tooLarge: drawable };
  return { nodes: nodeList, links: linkList, groups: bindingGroups(idx, nodeList) };
}

function bindingGroups(idx: DiIndex, nodes: DiNode[]): DiGroup[] {
  const groups = new Map<string, DiGroup>();
  const add = (cid: string) => {
    for (let cur: string | undefined = cid; cur; cur = idx.container.get(cur)?.parent) {
      const id = containerGroupId(cur);
      if (groups.has(id)) return;
      const c = idx.container.get(cur);
      if (!c) return;
      groups.set(id, { id, label: c.name, kind: c.kind, ...(c.parent ? { parent: containerGroupId(c.parent) } : {}) });
    }
  };
  for (const n of nodes) {
    if (n.type === 'missing') groups.set('g:missing', { id: 'g:missing', label: 'No provider found in the project', kind: 'missing' });
    else if (n.type === 'builtin') {
      const fw = n.container!.slice('builtin:'.length);
      groups.set(`g:${n.container}`, { id: `g:${n.container}`, label: `Provided by ${fw}`, kind: 'builtin' });
    } else if (n.container) add(n.container);
  }
  return [...groups.values()];
}

/** The group a node is drawn in. */
export function diGroupOfNode(level: DiLevel, n: DiNode, view: DiGraphView): string | undefined {
  if (level === 'containers') return view.groups.length ? `g:fw:${n.framework}` : undefined;
  if (n.type === 'missing') return 'g:missing';
  if (n.type === 'builtin') return `g:${n.container}`;
  return n.container ? containerGroupId(n.container) : undefined;
}

function focusOn(nodeList: DiNode[], linkList: DiLink[], focus: FocusSpec) {
  const keep = new Set([focus.id]);
  const outBy = new Map<string, string[]>();
  const inBy = new Map<string, string[]>();
  for (const l of linkList) {
    (outBy.get(l.from) ?? outBy.set(l.from, []).get(l.from)!).push(l.to);
    (inBy.get(l.to) ?? inBy.set(l.to, []).get(l.to)!).push(l.from);
  }
  let frontier = [focus.id];
  for (let d = 0; d < focus.depth && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      if (focus.direction !== 'dependents') for (const t of outBy.get(id) ?? []) if (!keep.has(t)) (keep.add(t), next.push(t));
      if (focus.direction !== 'dependencies') for (const s of inBy.get(id) ?? []) if (!keep.has(s)) (keep.add(s), next.push(s));
    }
    frontier = next;
  }
  return { nodeList: nodeList.filter((n) => keep.has(n.id)), linkList: linkList.filter((l) => keep.has(l.from) && keep.has(l.to)) };
}

/** Needs from bindings in one Gradle module resolved to bindings in another, for the module-link inspector. */
export function moduleDiUse(model: ProjectModel, from: string, to: string): { binding: number; need: number; target: number }[] {
  const di = model.di;
  const code = model.code;
  if (!di || !code) return [];
  const out: { binding: number; need: number; target: number }[] = [];
  di.bindings.forEach((b, bi) => {
    if (code.files[b.file]!.module !== from) return;
    b.needs.forEach((n, ni) => {
      for (const t of n.targets) if (code.files[di.bindings[t]!.file]!.module === to) out.push({ binding: bi, need: ni, target: t });
    });
  });
  return out;
}

/** Display name of a binding with its qualifier. */
export function bindingLabel(b: DiBinding): string {
  return qualified(b);
}
