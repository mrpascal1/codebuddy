import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, Crosshair, Gauge } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { insightsOf } from '@/core/analysis/insights';
import type { CodeClass, CodeEdge, ExternalUse } from '@/core/code/model';
import { codeIndex, packageNodeId, shortPackage, type CodeIndex, type CodeLink } from '@/core/graph/codeGraph';
import type { ProjectModel } from '@/core/model';
import { EvidenceLine, KindDot, SectionTitle } from '@/app/workspace/parts';
import { ClassDiSection } from '@/app/di/DiInspector';
import { LevelBadge } from '@/app/quality/LevelBadge';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER } from '@/core/quality/levels';
import type { RowLevels } from '@/core/quality/metrics';

const KIND_TEXT: Record<string, string> = {
  class: 'Class',
  interface: 'Interface',
  enum: 'Enum',
  annotation: 'Annotation',
  object: 'Object',
  record: 'Record',
  typealias: 'Type alias',
  file: 'Top-level functions',
  generated: 'Generated',
};

/** Where a code selection can lead: another code node, a module, or the focus. */
export interface CodeNav {
  onNode: (id: string) => void;
  onModule: (id: string) => void;
  onFocus: (id: string) => void;
  /** Open a node of the DI tab, and the bindings the filter shows. */
  di?: { onNode: (id: string) => void; visible: ReadonlySet<number> };
  /** Class quality levels (top-level class index → its unit and levels) and the way to the Quality tab. */
  quality?: { of: (classIndex: number) => { unit: number; levels: RowLevels } | undefined; open: (unit: number) => void };
}

/** A group of class-to-class references to one target (class, file or package), expandable to each reference. */
interface RefGroup {
  key: string;
  label: string;
  title: string;
  /** Node id to open, if the target can be shown. */
  target?: string;
  edges: CodeEdge[];
}

function group(idx: CodeIndex, edges: CodeEdge[], side: 'from' | 'to', by: 'class' | 'file' | 'package'): RefGroup[] {
  const groups = new Map<string, RefGroup>();
  for (const e of edges) {
    const ci = side === 'to' ? e.to : e.from;
    const c = idx.code.classes[ci]!;
    let key: string;
    let label: string;
    let title: string;
    let target: string | undefined;
    if (by === 'class' || c.file < 0) {
      key = `c:${ci}`;
      label = c.kind === 'generated' ? `${c.name} (${idx.modulePath.get(c.module) ?? c.module})` : c.name;
      title = c.fqn;
      target = c.file < 0 ? undefined : key;
    } else if (by === 'file') {
      const f = idx.code.files[c.file]!;
      key = `f:${c.file}`;
      label = f.path.slice(f.path.lastIndexOf('/') + 1);
      title = f.path;
      target = key;
    } else {
      key = packageNodeId(c.module, c.package);
      label = shortPackage(idx, c.package);
      title = `${c.package} in ${idx.modulePath.get(c.module) ?? c.module}`;
      target = key;
    }
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label, title, target, edges: [] }));
    g.edges.push(e);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function RefRow({ idx, g, onNode }: { idx: CodeIndex; g: RefGroup; onNode: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const kinds = [...new Set(g.edges.flatMap((e) => e.kinds))];
  const count = g.edges.reduce((n, e) => n + e.count, 0);
  const inferred = g.edges.every((e) => e.inferred);
  return (
    <li className="rounded-md border bg-card">
      <div className="flex items-center gap-1 px-1 py-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Hide the references' : 'Show the references'}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        </button>
        <div className="min-w-0 flex-1">
          {g.target ? (
            <button type="button" onClick={() => onNode(g.target!)} title={g.title} className="max-w-full truncate text-left font-mono text-xs hover:underline">
              {g.label}
            </button>
          ) : (
            <span className="block truncate font-mono text-xs text-muted-foreground" title={g.title}>
              {g.label}
            </span>
          )}
        </div>
        {kinds
          .filter((k) => k !== 'uses')
          .map((k) => (
            <Badge key={k} variant="secondary" className="text-[10px]">
              {k}
            </Badge>
          ))}
        {inferred && (
          <Badge variant="outline" className="text-[10px]" title="The name matched more than one class, e.g. the same class in two flavors">
            inferred
          </Badge>
        )}
        <span className="px-1 font-mono text-[10px] text-muted-foreground tabular-nums" title={`${count} reference${count === 1 ? '' : 's'}`}>
          ×{count}
        </span>
      </div>
      {open && (
        <ul className="space-y-2 border-t px-3 py-2">
          {g.edges.slice(0, 50).map((e, i) => {
            const from = idx.code.classes[e.from]!;
            const to = idx.code.classes[e.to]!;
            return (
              <li key={i} className="space-y-1">
                <p className="flex items-center gap-1 font-mono text-[11px]">
                  {from.name} <ArrowRight className="size-3 text-muted-foreground" /> {to.name}
                  <span className="text-muted-foreground">· {e.kinds.join(', ')}</span>
                </p>
                <EvidenceLine ev={{ file: idx.code.files[from.file]!.path, line: e.line, text: e.text }} />
              </li>
            );
          })}
          {g.edges.length > 50 && <li className="text-xs text-muted-foreground">…and {g.edges.length - 50} more classes</li>}
        </ul>
      )}
    </li>
  );
}

function RefList({ idx, groups, empty, onNode }: { idx: CodeIndex; groups: RefGroup[]; empty: string; onNode: (id: string) => void }) {
  if (!groups.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {groups.map((g) => (
        <RefRow key={g.key} idx={idx} g={g} onNode={onNode} />
      ))}
    </ul>
  );
}

function ExternalList({ uses }: { uses: ExternalUse[] }) {
  if (!uses.length) return <p className="text-xs text-muted-foreground">Uses nothing from outside the project (language built-ins such as String or List aren’t listed).</p>;
  return (
    <ul className="space-y-2">
      {uses.map((u) => (
        <li key={u.package} className="rounded-md border px-2.5 py-1.5">
          <p className={cn('font-mono text-xs break-all', !u.package && 'text-muted-foreground')} title={u.package ? undefined : 'Not imported by name; may be inherited, from a wildcard import, or generated code'}>
            {u.package || 'Unknown package'}
          </p>
          <p className="mt-0.5 font-mono text-[11px] break-words text-muted-foreground">{u.names.join(', ')}</p>
        </li>
      ))}
    </ul>
  );
}

function mergeExternal(classes: CodeClass[]): ExternalUse[] {
  const m = new Map<string, Set<string>>();
  for (const c of classes) for (const u of c.external) {
    let s = m.get(u.package);
    if (!s) m.set(u.package, (s = new Set()));
    u.names.forEach((n) => s.add(n));
  }
  return [...m]
    .map(([pkg, names]) => ({ package: pkg, names: [...names].sort() }))
    .sort((a, b) => (a.package === '' ? 1 : b.package === '' ? -1 : a.package.localeCompare(b.package)));
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function ModuleChip({ model, id, onModule }: { model: ProjectModel; id: string; onModule: (id: string) => void }) {
  const m = model.modules.find((x) => x.id === id);
  if (!m) return null;
  return (
    <button type="button" onClick={() => onModule(id)} className="inline-flex items-center gap-1.5 font-mono hover:underline">
      <KindDot kind={m.kind} className="size-2" />
      {m.build ? `${m.build} ${m.path}` : m.path}
    </button>
  );
}

/**
 * Details for a code node: its references in and out (grouped like the level it is on), and what it uses from
 * outside the project.
 */
export function CodeNodeDetails({ model, id, nav }: { model: ProjectModel; id: string; nav: CodeNav }) {
  const idx = codeIndex(model);
  const data = useMemo(() => {
    if (!idx) return null;
    const kind = id.charAt(0);
    let classes: number[] = [];
    if (kind === 'c') classes = [Number(id.slice(2))];
    else if (kind === 'f') classes = idx.classesOfFile[Number(id.slice(2))] ?? [];
    else if (kind === 'p') {
      const cut = id.lastIndexOf('|');
      const [module, pkg] = [id.slice(2, cut), id.slice(cut + 1)];
      idx.code.classes.forEach((c, i) => c.file >= 0 && c.module === module && c.package === pkg && classes.push(i));
    } else return { kind, classes, out: [], in: [] };
    const own = new Set(classes);
    const out = classes.flatMap((c) => idx.outgoing[c]!.map((e) => idx.code.edges[e]!)).filter((e) => !own.has(e.to));
    const inc = classes.flatMap((c) => idx.incoming[c]!.map((e) => idx.code.edges[e]!)).filter((e) => !own.has(e.from));
    return { kind, classes, out, in: inc };
  }, [idx, id]);
  if (!idx || !data) return null;

  if (data.kind === 'x') {
    const pkg = id.slice(2);
    const users = idx.code.classes.flatMap((c, i) => (c.external.some((u) => u.package === pkg) ? [i] : []));
    return (
      <div className="space-y-4" data-testid="code-details" data-node={id}>
        <div>
          <h2 className="font-mono text-base font-semibold break-all">{pkg || 'Unknown package'}</h2>
          <Badge variant="outline" className="mt-2">
            Outside the project
          </Badge>
        </div>
        <div>
          <SectionTitle count={users.length}>Used by</SectionTitle>
          <ul className="space-y-1.5">
            {users.map((i) => {
              const c = idx.code.classes[i]!;
              const names = c.external.find((u) => u.package === pkg)!.names;
              return (
                <li key={i} className="rounded-md border px-2.5 py-1.5">
                  <button type="button" className="font-mono text-xs hover:underline" onClick={() => nav.onNode(`c:${i}`)}>
                    {c.name}
                  </button>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{names.join(', ')}</p>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    );
  }

  const by = data.kind === 'p' ? 'package' : data.kind === 'f' ? 'file' : 'class';
  const outGroups = group(idx, data.out, 'to', by);
  const inGroups = group(idx, data.in, 'from', by);
  const classes = data.classes.map((i) => idx.code.classes[i]!);
  const external = mergeExternal(classes);
  const first = classes[0];

  let header: React.ReactNode;
  if (data.kind === 'c' && first) {
    const file = idx.code.files[first.file]!;
    header = (
      <>
        <div>
          <h2 className={cn('font-mono text-base font-semibold break-all', (first.kind === 'interface' || first.kind === 'annotation') && 'italic')}>{first.name}</h2>
          <p className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">{first.fqn}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{KIND_TEXT[first.kind] ?? first.kind}</Badge>
            <Badge variant="outline">{file.lang === 'kotlin' ? 'Kotlin' : 'Java'}</Badge>
            {file.sourceSet !== 'main' && <Badge variant="secondary">src/{file.sourceSet}</Badge>}
            {insightsOf(model).cycles.classes.some((c) => c.nodes.includes(id)) && (
              <Badge variant="outline" className="border-destructive/50 text-destructive" title="Production classes that reach each other through references; see Insights → Cycles">
                In a class cycle
              </Badge>
            )}
          </div>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => nav.onFocus(id)}>
            <Crosshair data-icon="inline-start" /> Focus graph on this class
          </Button>
        </div>
        <EvidenceLine ev={{ file: file.path, line: first.line, text: '' }} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          <Fact label="Module">
            <ModuleChip model={model} id={first.module} onModule={nav.onModule} />
          </Fact>
          <Fact label="Package">
            <button type="button" className="font-mono break-all hover:underline" onClick={() => nav.onNode(packageNodeId(first.module, first.package))}>
              {first.package || '(default package)'}
            </button>
          </Fact>
          {first.annotations.length > 0 && <Fact label="Annotations">{<span className="font-mono">{first.annotations.map((a) => `@${a}`).join(' ')}</span>}</Fact>}
          {first.nested.length > 0 && <Fact label="Nested">{<span className="font-mono">{first.nested.join(', ')}</span>}</Fact>}
        </dl>
        <ClassQualitySection classIndex={Number(id.slice(2))} nav={nav} />
      </>
    );
  } else if (data.kind === 'f') {
    const fi = Number(id.slice(2));
    const file = idx.code.files[fi]!;
    header = (
      <>
        <div>
          <h2 className="font-mono text-base font-semibold break-all">{file.path.slice(file.path.lastIndexOf('/') + 1)}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{file.lang === 'kotlin' ? 'Kotlin' : 'Java'}</Badge>
            {file.sourceSet !== 'main' && <Badge variant="secondary">src/{file.sourceSet}</Badge>}
            {file.hasErrors && (
              <Badge variant="destructive" title="The parser had to skip broken syntax; some references may be missing">
                syntax errors
              </Badge>
            )}
          </div>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => nav.onFocus(id)}>
            <Crosshair data-icon="inline-start" /> Focus graph on this file
          </Button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          <Fact label="Path">
            <code className="font-mono break-all">{file.path}</code>
          </Fact>
          <Fact label="Module">
            <ModuleChip model={model} id={file.module} onModule={nav.onModule} />
          </Fact>
          <Fact label="Lines">{file.loc.toLocaleString()}</Fact>
        </dl>
        <ClassList idx={idx} classes={data.classes} onNode={nav.onNode} />
      </>
    );
  } else {
    const cut = id.lastIndexOf('|');
    const [module, pkg] = [id.slice(2, cut), id.slice(cut + 1)];
    const files = new Set(classes.map((c) => c.file));
    const ins = insightsOf(model);
    const pm = ins.metrics.packages.find((p) => p.id === id);
    const cycle = ins.cycles.packages.find((c) => c.nodes.includes(id));
    header = (
      <>
        <div>
          <h2 className="font-mono text-base font-semibold break-all">{pkg || '(default package)'}</h2>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => nav.onFocus(id)}>
            <Crosshair data-icon="inline-start" /> Focus graph on this package
          </Button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          <Fact label="Module">
            <ModuleChip model={model} id={module} onModule={nav.onModule} />
          </Fact>
          <Fact label="Files">{files.size}</Fact>
          <Fact label="Lines">{[...files].reduce((n, f) => n + idx.code.files[f]!.loc, 0).toLocaleString()}</Fact>
          {pm && (
            <Fact label="Coupling">
              <span data-testid="package-metrics-facts">
                fan-in {pm.fanIn} · fan-out {pm.fanOut}
                {pm.instability !== undefined && ` · instability ${pm.instability.toFixed(2)}`}
              </span>
            </Fact>
          )}
          {cycle && (
            <Fact label="Cycle">
              <span className="text-destructive">In a cycle of {cycle.nodes.length} packages</span>
            </Fact>
          )}
        </dl>
        <ClassList idx={idx} classes={data.classes} onNode={nav.onNode} />
      </>
    );
  }

  return (
    <div className="space-y-5" data-testid="code-details" data-node={id}>
      {header}
      <Tabs defaultValue="out">
        <TabsList className="w-full">
          <TabsTrigger value="out">Uses {outGroups.length}</TabsTrigger>
          <TabsTrigger value="in">Used by {inGroups.length}</TabsTrigger>
          <TabsTrigger value="ext">Outside {external.length}</TabsTrigger>
        </TabsList>
        <TabsContent value="out" className="mt-3">
          <RefList idx={idx} groups={outGroups} empty="Uses no other code in the project." onNode={nav.onNode} />
        </TabsContent>
        <TabsContent value="in" className="mt-3">
          <RefList idx={idx} groups={inGroups} empty="Nothing in the project refers to it." onNode={nav.onNode} />
        </TabsContent>
        <TabsContent value="ext" className="mt-3">
          <ExternalList uses={external} />
        </TabsContent>
      </Tabs>
      {data.kind === 'c' && nav.di && <ClassDiSection model={model} classIndex={data.classes[0]!} visible={nav.di.visible} onNode={nav.di.onNode} />}
    </div>
  );
}

function ClassList({ idx, classes, onNode }: { idx: CodeIndex; classes: number[]; onNode: (id: string) => void }) {
  if (!classes.length) return null;
  return (
    <div>
      <SectionTitle count={classes.length}>Declares</SectionTitle>
      <ul className="flex flex-wrap gap-1.5">
        {classes.map((i) => {
          const c = idx.code.classes[i]!;
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => onNode(`c:${i}`)}
                title={`${KIND_TEXT[c.kind] ?? c.kind} ${c.fqn}`}
                className={cn('rounded border px-1.5 py-0.5 font-mono text-[11px] hover:bg-muted', (c.kind === 'interface' || c.kind === 'annotation') && 'italic')}
              >
                {c.name}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Details for an arrow of the code graph: every class-to-class reference it stands for. */
export function CodeLinkDetails({ model, link, label, nav }: { model: ProjectModel; link: CodeLink | undefined; label: (id: string) => string; nav: CodeNav }) {
  const idx = codeIndex(model);
  if (!idx || !link) return <p className="text-xs text-muted-foreground">This link is not in the current view.</p>;
  const edges = link.edges.map((e) => idx.code.edges[e]!);
  const groups = group(idx, edges, 'to', 'class');
  return (
    <div className="space-y-4" data-testid="code-link-details">
      <div className="flex flex-wrap items-center gap-2 font-mono text-sm font-semibold">
        <button type="button" className="hover:underline" onClick={() => nav.onNode(link.from)}>
          {label(link.from)}
        </button>
        <ArrowRight className="size-4 text-muted-foreground" />
        <button type="button" className="hover:underline" onClick={() => nav.onNode(link.to)}>
          {label(link.to)}
        </button>
      </div>
      {link.to.startsWith('x:') ? (
        <p className="text-xs text-muted-foreground">{link.count} name{link.count === 1 ? '' : 's'} used from this outside package. Select the package to see which.</p>
      ) : (
        <>
          <SectionTitle count={link.count}>References</SectionTitle>
          <RefList idx={idx} groups={groups} empty="No references." onNode={nav.onNode} />
        </>
      )}
    </div>
  );
}

/** "In code" section for a module-to-module link: does any code actually use the dependency? */
export function ModuleLinkCodeUse({ model, edges, from, to, onNode }: { model: ProjectModel; edges: CodeEdge[]; from: string; to: string; onNode: (id: string) => void }) {
  const idx = codeIndex(model);
  if (!idx) return null;
  const path = (id: string) => idx.modulePath.get(id) ?? id;
  const groups = group(idx, edges, 'to', 'class');
  const count = edges.reduce((n, e) => n + e.count, 0);
  return (
    <div data-testid="link-code-use">
      <SectionTitle count={count}>In code</SectionTitle>
      {edges.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No Java or Kotlin code in <span className="font-mono">{path(from)}</span> refers to <span className="font-mono">{path(to)}</span>. Use from XML layouts, resources, reflection or dependency injection alone isn’t checked.
        </p>
      ) : (
        <RefList idx={idx} groups={groups} empty="" onNode={onNode} />
      )}
    </div>
  );
}

/** The class's quality levels, with the way to its full metrics. */
function ClassQualitySection({ classIndex, nav }: { classIndex: number; nav: CodeNav }) {
  const q = nav.quality?.of(classIndex);
  if (!q) return null;
  return (
    <section className="space-y-2" data-testid="code-quality">
      <SectionTitle>Quality</SectionTitle>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="font-medium">Overall</span>
        <LevelBadge level={q.levels.overall} className="justify-self-start" />
        {ATTRIBUTE_ORDER.map((a) => (
          <div key={a} className="contents">
            <span className="text-muted-foreground">{ATTRIBUTE_LABEL[a]}</span>
            <LevelBadge level={q.levels.attr[a]} className="justify-self-start" />
          </div>
        ))}
      </div>
      <Button variant="outline" size="sm" onClick={() => nav.quality!.open(q.unit)} data-testid="code-open-quality">
        <Gauge data-icon="inline-start" /> Open in Quality
      </Button>
    </section>
  );
}
