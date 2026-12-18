import type { CodeClass, CodeEdge, CodeEdgeKind, CodeFile, CodeModel } from '@/core/code/model';
import type { ModuleKind, ProjectModel } from '@/core/model';
import { buildLogicIds, variantChoices, type GraphFilter, type VariantChoices } from './moduleGraph';

export type CodeLevel = 'package' | 'file' | 'class';

/** Most nodes the File and Class levels draw at once; above it the view asks to narrow down. */
export const CODE_NODE_CAP = 2000;

export type CodeNodeType = 'package' | 'file' | 'class' | 'external';

export interface CodeNode {
  /** `p:<module>|<package>`, `f:<file index>`, `c:<class index>` or `x:<package>`. */
  id: string;
  type: CodeNodeType;
  label: string;
  /** Module id ('' for outside packages). */
  module: string;
  package: string;
  /** Class kind for class nodes ('interface', 'object'…). */
  kind?: string;
  /** Classes it stands for (indices into CodeModel.classes). */
  classes: number[];
}

/** One drawn arrow, standing for every class-to-class reference between the two nodes. */
export interface CodeLink {
  id: string;
  from: string;
  to: string;
  /** Indices into CodeModel.edges; empty for links to outside packages. */
  edges: number[];
  kinds: CodeEdgeKind[];
  count: number;
  /** Every reference matched more than one class. */
  inferred: boolean;
}

export interface CodeGroup {
  id: string;
  label: string;
  parent?: string;
  /** Module kind for module groups, for the border colour. */
  moduleKind?: ModuleKind;
}

export interface CodeGraphView {
  nodes: CodeNode[];
  links: CodeLink[];
  groups: CodeGroup[];
  /** Nodes the level has before narrowing, when over the cap (nothing is drawn then). */
  tooLarge?: number;
}

/** Narrows the File and Class levels to one module, or one package of a module. */
export interface CodeScope {
  module: string;
  package?: string;
}

export type FocusSpec = { id: string; depth: number; direction: 'both' | 'dependencies' | 'dependents' };

export const packageNodeId = (module: string, pkg: string) => `p:${module}|${pkg}`;

/** Precomputed lookups for one model, built once and reused across filter changes. */
export interface CodeIndex {
  code: CodeModel;
  /** Class indices per file index. */
  classesOfFile: number[][];
  outgoing: number[][];
  incoming: number[][];
  /** Shared leading package (e.g. `com.example.app`), stripped from package labels. */
  commonPrefix: string;
  moduleKind: Map<string, ModuleKind>;
  modulePath: Map<string, string>;
}

const indexCache = new WeakMap<CodeModel, CodeIndex>();

export function codeIndex(model: ProjectModel): CodeIndex | undefined {
  const code = model.code;
  if (!code) return undefined;
  let idx = indexCache.get(code);
  if (idx) return idx;
  const classesOfFile: number[][] = code.files.map(() => []);
  code.classes.forEach((c, i) => c.file >= 0 && classesOfFile[c.file]!.push(i));
  const outgoing: number[][] = code.classes.map(() => []);
  const incoming: number[][] = code.classes.map(() => []);
  code.edges.forEach((e, i) => {
    outgoing[e.from]!.push(i);
    incoming[e.to]!.push(i);
  });
  idx = {
    code,
    classesOfFile,
    outgoing,
    incoming,
    commonPrefix: commonPackagePrefix(code.files.map((f) => f.package).filter(Boolean)),
    moduleKind: new Map(model.modules.map((m) => [m.id, m.kind])),
    modulePath: new Map(model.modules.map((m) => [m.id, m.path])),
  };
  indexCache.set(code, idx);
  return idx;
}

/**
 * The longest dotted prefix that most packages (80%) share, e.g. `com.google.samples.apps.nowinandroid` even when a
 * sample module or a test helper uses another package. Packages without it keep their full name.
 */
export function commonPackagePrefix(pkgs: string[]): string {
  const list = [...new Set(pkgs)];
  if (!list.length) return '';
  const need = Math.ceil(list.length * 0.8);
  let prefix = '';
  for (let depth = 1; ; depth++) {
    const counts = new Map<string, number>();
    for (const p of list) {
      const parts = p.split('.');
      if (parts.length < depth) continue;
      const key = parts.slice(0, depth).join('.');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [k, c] of counts) if (c > bestCount) [best, bestCount] = [k, c];
    if (bestCount < need || (prefix && !best.startsWith(prefix + '.'))) return prefix;
    prefix = best;
  }
}

/** `com.example.app.feature.home` → `feature.home` when most packages start with `com.example.app`. */
export function shortPackage(idx: CodeIndex, pkg: string): string {
  if (!pkg) return '(default package)';
  const pre = idx.commonPrefix;
  if (!pre) return pkg;
  if (pkg === pre) return pre.slice(pre.lastIndexOf('.') + 1);
  return pkg.startsWith(pre + '.') ? pkg.slice(pre.length + 1) : pkg;
}

/** Whether a file is shown under the current scopes, variant and build-logic filters. */
export function fileVisible(file: CodeFile, f: GraphFilter, choices: VariantChoices, hiddenModules: Set<string>): boolean {
  if (hiddenModules.has(file.module) || !f.scopes.includes(file.scope)) return false;
  for (const t of file.variant ?? []) {
    const isBuildType = choices.buildTypes.includes(t);
    if (isBuildType && f.buildType && t !== f.buildType) return false;
    if (!isBuildType && f.flavor && t !== f.flavor) return false;
  }
  return true;
}

/** Classes shown under the filter (generated R / BuildConfig never are; they have no source). */
const visibleCache = new WeakMap<ProjectModel, { f: GraphFilter; v: ReadonlySet<number> }>();

/** Classes the filter shows; the last answer per model is kept (the code graph and the level counts both ask). */
export function visibleClasses(model: ProjectModel, f: GraphFilter): ReadonlySet<number> {
  const hit = visibleCache.get(model);
  if (hit && hit.f === f) return hit.v;
  const v = computeVisibleClasses(model, f);
  visibleCache.set(model, { f, v });
  return v;
}

function computeVisibleClasses(model: ProjectModel, f: GraphFilter): Set<number> {
  const code = model.code;
  const out = new Set<number>();
  if (!code) return out;
  const choices = variantChoices(model);
  const hidden = f.showBuildLogic ? new Set<string>() : buildLogicIds(model);
  const fileOk = code.files.map((file) => fileVisible(file, f, choices, hidden));
  code.classes.forEach((c, i) => {
    if (c.file >= 0 && fileOk[c.file]) out.add(i);
  });
  return out;
}

function nodeKeyOf(level: CodeLevel, c: CodeClass, i: number): string {
  if (level === 'package') return packageNodeId(c.module, c.package);
  if (level === 'file') return `f:${c.file}`;
  return `c:${i}`;
}

/**
 * Nodes, links and groups for one level of the code view. The File and Class levels are limited to `scope` or a
 * focus; when what is left is still over CODE_NODE_CAP, nothing is drawn and `tooLarge` says how many there were.
 */
export function codeGraph(model: ProjectModel, f: GraphFilter, level: CodeLevel, scope?: CodeScope, focus?: FocusSpec, only?: ReadonlySet<string>): CodeGraphView {
  const idx = codeIndex(model);
  if (!idx) return { nodes: [], links: [], groups: [] };
  const { code } = idx;
  const visible = visibleClasses(model, f);

  const nodes = new Map<string, CodeNode>();
  const keyOfClass = new Map<number, string>();
  // A scope without a focus keeps only its own classes (plus outside packages): the rest need no nodes.
  const narrow = !only && !focus && scope;
  for (const i of visible) {
    const c = code.classes[i]!;
    if (narrow && (c.module !== narrow.module || (narrow.package !== undefined && c.package !== narrow.package))) continue;
    const key = nodeKeyOf(level, c, i);
    keyOfClass.set(i, key);
    let n = nodes.get(key);
    if (!n) {
      const file = code.files[c.file]!;
      const label = level === 'package' ? shortPackage(idx, c.package) : level === 'file' ? file.path.slice(file.path.lastIndexOf('/') + 1) : c.name;
      n = { id: key, type: level, label, module: c.module, package: c.package, classes: [] };
      if (level === 'class') n.kind = c.kind;
      nodes.set(key, n);
    }
    n.classes.push(i);
  }

  const focused = !only && !!focus && nodes.has(focus.id);
  const scoped = !only && !focused && scope ? scope : undefined;
  const inScope = (n: CodeNode) => !!scoped && n.module === scoped.module && (scoped.package === undefined || n.package === scoped.package);
  // Without a focus, the number of nodes to draw is known before the links are built (outside packages don't count):
  // a level that is too large to draw stops here, without going through every reference in the project.
  if (!focused) {
    let drawable = 0;
    for (const n of nodes.values()) if (only ? only.has(n.id) : !scoped || inScope(n)) drawable++;
    if (drawable > CODE_NODE_CAP) return { nodes: [], links: [], groups: [], tooLarge: drawable };
  }

  // Within a scope only references leaving the scope's classes can be kept, so only those are looked at (in the
  // project's order, as when all are).
  let edgeOrder: number[] | undefined;
  if (scoped) {
    edgeOrder = [];
    for (const [ci, key] of keyOfClass) if (inScope(nodes.get(key)!)) for (const ei of idx.outgoing[ci]!) edgeOrder.push(ei);
    edgeOrder.sort((a, b) => a - b);
  }

  const links = new Map<string, CodeLink>();
  const addEdge = (e: CodeEdge, ei: number) => {
    const a = keyOfClass.get(e.from);
    const b = keyOfClass.get(e.to);
    if (!a || !b || a === b) return;
    const id = `${a}->${b}`;
    let l = links.get(id);
    if (!l) links.set(id, (l = { id, from: a, to: b, edges: [], kinds: [], count: 0, inferred: true }));
    l.edges.push(ei);
    l.count += e.count;
    for (const k of e.kinds) if (!l.kinds.includes(k)) l.kinds.push(k);
    if (!e.inferred) l.inferred = false;
  };
  if (edgeOrder) for (const ei of edgeOrder) addEdge(code.edges[ei]!, ei);
  else code.edges.forEach(addEdge);

  if (f.showExternal) {
    for (const n of [...nodes.values()]) {
      if (n.type === 'external' || (scoped && !inScope(n))) continue;
      const perPkg = new Map<string, number>();
      for (const ci of n.classes) for (const u of code.classes[ci]!.external) perPkg.set(u.package, (perPkg.get(u.package) ?? 0) + u.names.length);
      for (const [pkg, count] of perPkg) {
        const xid = `x:${pkg}`;
        if (!nodes.has(xid)) nodes.set(xid, { id: xid, type: 'external', label: pkg || 'Unknown package', module: '', package: pkg, classes: [] });
        const id = `${n.id}->${xid}`;
        links.set(id, { id, from: n.id, to: xid, edges: [], kinds: ['uses'], count, inferred: false });
      }
    }
  }

  let nodeList = [...nodes.values()];
  let linkList = [...links.values()];

  if (only) {
    nodeList = nodeList.filter((n) => only.has(n.id));
    linkList = linkList.filter((l) => only.has(l.from) && only.has(l.to));
  } else if (focus && nodes.has(focus.id)) {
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
    nodeList = nodeList.filter((n) => keep.has(n.id));
    linkList = linkList.filter((l) => keep.has(l.from) && keep.has(l.to));
  } else if (scope) {
    const inScope = (n: CodeNode) => n.module === scope.module && (scope.package === undefined || n.package === scope.package);
    const keep = new Set(nodeList.filter(inScope).map((n) => n.id));
    // Outside packages stay when something in scope uses them.
    for (const l of linkList) if (keep.has(l.from) && l.to.startsWith('x:')) keep.add(l.to);
    nodeList = nodeList.filter((n) => keep.has(n.id));
    linkList = linkList.filter((l) => keep.has(l.from) && keep.has(l.to));
  }

  const drawable = nodeList.filter((n) => n.type !== 'external').length;
  if (drawable > CODE_NODE_CAP) return { nodes: [], links: [], groups: [], tooLarge: drawable };

  return { nodes: nodeList, links: linkList, groups: groupsFor(idx, level, nodeList) };
}

/** Module boxes, and package boxes inside them at the File and Class levels. */
function groupsFor(idx: CodeIndex, level: CodeLevel, nodes: CodeNode[]): CodeGroup[] {
  const groups = new Map<string, CodeGroup>();
  for (const n of nodes) {
    if (n.type === 'external') {
      if (!groups.has('g:x')) groups.set('g:x', { id: 'g:x', label: 'Outside the project' });
      continue;
    }
    const mid = `g:m:${n.module}`;
    if (!groups.has(mid)) groups.set(mid, { id: mid, label: idx.modulePath.get(n.module) ?? n.module, moduleKind: idx.moduleKind.get(n.module) });
    if (level !== 'package') {
      const pid = `g:p:${n.module}|${n.package}`;
      if (!groups.has(pid)) groups.set(pid, { id: pid, label: shortPackage(idx, n.package), parent: mid });
    }
  }
  return [...groups.values()];
}

/** The group a node is drawn in. */
export function groupOfNode(level: CodeLevel, n: CodeNode): string {
  if (n.type === 'external') return 'g:x';
  return level === 'package' ? `g:m:${n.module}` : `g:p:${n.module}|${n.package}`;
}

/** How many nodes each level would have under the filter, for the level switch. */
export function levelCounts(model: ProjectModel, f: GraphFilter): Record<CodeLevel, number> {
  const code = model.code;
  if (!code) return { package: 0, file: 0, class: 0 };
  const vis = visibleClasses(model, f);
  const pk = new Set<string>();
  const fl = new Set<number>();
  for (const i of vis) {
    const c = code.classes[i]!;
    pk.add(packageNodeId(c.module, c.package));
    fl.add(c.file);
  }
  return { package: pk.size, file: fl.size, class: vis.size };
}

/** Classes used by / using a class, for the inspector. */
export function classNeighbours(model: ProjectModel, ci: number) {
  const idx = codeIndex(model)!;
  return { out: idx.outgoing[ci]!.map((e) => idx.code.edges[e]!), in: idx.incoming[ci]!.map((e) => idx.code.edges[e]!) };
}

/** Class-to-class references from one module to another, for the module inspector. */
export function moduleCodeUse(model: ProjectModel, from: string, to: string): CodeEdge[] {
  const code = model.code;
  if (!code) return [];
  return code.edges.filter((e) => code.classes[e.from]!.module === from && code.classes[e.to]!.module === to);
}
