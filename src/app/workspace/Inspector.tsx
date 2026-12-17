import { useMemo } from 'react';
import { ArrowRight, Crosshair, MousePointerClick, Shapes, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { moduleCodeUse, type CodeLink } from '@/core/graph/codeGraph';
import { edgesOf, libraryUsage, type ModuleLink } from '@/core/graph/moduleGraph';
import { CodeLinkDetails, CodeNodeDetails, ModuleLinkCodeUse, type CodeNav } from '@/app/code/CodeInspector';
import { DiLinkDetails, DiNodeDetails, ModuleLinkDiUse, type DiNav } from '@/app/di/DiInspector';
import type { DiLink } from '@/core/graph/diGraph';
import type { DependencyEdge, Module, ProjectModel } from '@/core/model';
import { EdgeRow, EvidenceLine, KindBadge, SectionTitle, ViaChain } from './parts';
import { insightsOf } from '@/core/analysis/insights';

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export type Selection =
  | { type: 'module'; id: string }
  | { type: 'link'; id: string }
  | { type: 'library'; id: string }
  /** A node of the code view: `p:` package, `f:` file, `c:` class, `x:` outside package. */
  | { type: 'code'; id: string }
  | { type: 'code-link'; id: string }
  /** A node of the DI view: `c:` container, `b:` binding, `m:` missing type, `n:` framework-provided type. */
  | { type: 'di'; id: string }
  | { type: 'di-link'; id: string }
  /** A class in the Quality tab: id is its class-metrics unit index. */
  | { type: 'quality'; id: string }
  | null;

interface Props {
  model: ProjectModel;
  selection: Selection;
  links: Map<string, ModuleLink>;
  codeLinks: Map<string, CodeLink>;
  codeLabel: (id: string) => string;
  codeNav: CodeNav;
  diLinks: Map<string, DiLink>;
  diLabel: (id: string) => string;
  diNav: DiNav;
  onSelect: (s: Selection) => void;
  onFocus: (id: string) => void;
  /** Open the Code tab on a module. */
  onShowCode: (moduleId: string) => void;
  onClose: () => void;
  /** Details of a class in the Quality tab. */
  renderQuality: (unit: number) => React.ReactNode;
}

export function Inspector({ model, selection, links, codeLinks, codeLabel, codeNav, diLinks, diLabel, diNav, onSelect, onFocus, onShowCode, onClose, renderQuality }: Props) {
  const modules = useMemo(() => new Map(model.modules.map((m) => [m.id, m])), [model]);
  const body = (() => {
    if (!selection) return <Nothing />;
    if (selection.type === 'module') {
      const m = modules.get(selection.id);
      return m ? <ModuleDetails model={model} m={m} modules={modules} onSelect={onSelect} onFocus={onFocus} onShowCode={onShowCode} /> : <Nothing />;
    }
    if (selection.type === 'code') return <CodeNodeDetails key={selection.id} model={model} id={selection.id} nav={codeNav} />;
    if (selection.type === 'code-link') return <CodeLinkDetails model={model} link={codeLinks.get(selection.id)} label={codeLabel} nav={codeNav} />;
    if (selection.type === 'di') return <DiNodeDetails key={selection.id} model={model} id={selection.id} nav={diNav} />;
    if (selection.type === 'quality') return renderQuality(Number(selection.id));
    if (selection.type === 'di-link') return <DiLinkDetails model={model} link={diLinks.get(selection.id)} label={diLabel} nav={diNav} />;
    if (selection.type === 'link') return <LinkDetails model={model} id={selection.id} links={links} modules={modules} onSelect={onSelect} onNode={codeNav.onNode} diNav={diNav} />;
    return <LibraryDetails model={model} id={selection.id} modules={modules} onSelect={onSelect} />;
  })();
  return (
    <aside className="flex h-full min-w-0 flex-col bg-card" aria-label="Inspector" data-testid="inspector">
      <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
        <span className="text-xs font-medium text-muted-foreground">Inspector</span>
        {selection && (
          <Button variant="ghost" size="icon-xs" aria-label="Clear selection" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-4">{body}</div>
      </ScrollArea>
    </aside>
  );
}

function Nothing() {
  return (
    <Empty className="border-0 p-6">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MousePointerClick />
        </EmptyMedia>
        <EmptyTitle>Nothing selected</EmptyTitle>
        <EmptyDescription>Select a module, class or arrow in the graph, or pick one from the list, to see why each dependency exists.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function moduleLabel(m: Module | undefined, id: string) {
  if (!m) return id;
  return m.build ? `${m.build} ${m.path}` : m.path;
}

function ModuleDetails({
  model,
  m,
  modules,
  onSelect,
  onFocus,
  onShowCode,
}: {
  model: ProjectModel;
  m: Module;
  modules: Map<string, Module>;
  onSelect: (s: Selection) => void;
  onFocus: (id: string) => void;
  onShowCode: (id: string) => void;
}) {
  const e = useMemo(() => edgesOf(model, m.id), [model, m.id]);
  const code = useMemo(() => {
    if (!model.code) return undefined;
    const files = model.code.files.filter((f) => f.module === m.id);
    const classes = model.code.classes.filter((c) => c.module === m.id && c.file >= 0).length;
    return { files: files.length, classes, loc: files.reduce((n, f) => n + f.loc, 0) };
  }, [model, m.id]);
  const flavors = m.flavors.map((f) => (f.dimension ? `${f.name} (${f.dimension})` : f.name));
  return (
    <div className="space-y-5" data-testid="module-details" data-module={m.id}>
      <div>
        <h2 className="font-mono text-base font-semibold break-all">{moduleLabel(m, m.id)}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <KindBadge kind={m.kind} />
          {m.build && <Badge variant="secondary">Included build: {m.build}</Badge>}
          {m.discovered && (
            <Badge variant="outline" title="Settings could not be read statically; this module was found by its build file">
              found by folder scan
            </Badge>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onFocus(m.id)}>
            <Crosshair data-icon="inline-start" /> Focus graph on this module
          </Button>
          {code && code.files > 0 && (
            <Button variant="outline" size="sm" onClick={() => onShowCode(m.id)} data-testid="show-module-code">
              <Shapes data-icon="inline-start" /> Show its code
            </Button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <Fact label="Directory">
          <code className="font-mono">{m.dir || '.'}</code>
        </Fact>
        {m.buildFile && (
          <Fact label="Build file">
            <code className="font-mono">{m.buildFile}</code>
          </Fact>
        )}
        {m.namespace && (
          <Fact label="Namespace">
            <code className="font-mono">{m.namespace}</code>
          </Fact>
        )}
        {m.buildTypes.length > 0 && <Fact label="Build types">{m.buildTypes.join(', ')}</Fact>}
        {flavors.length > 0 && <Fact label="Flavors">{flavors.join(', ')}</Fact>}
        {m.kmpTargets.length > 0 && <Fact label="KMP targets">{m.kmpTargets.join(', ')}</Fact>}
        {m.sourceSets.length > 0 && <Fact label="Source sets">{m.sourceSets.join(', ')}</Fact>}
        {code && (
          <Fact label="Code">
            {count(code.files, 'file')} · {count(code.classes, 'class', 'classes')} · {count(code.loc, 'line')}
          </Fact>
        )}
      </dl>

      <ModuleMetricsFacts model={model} id={m.id} />

      <Tabs defaultValue="deps">
        <TabsList className="w-full">
          <TabsTrigger value="deps">Depends on {e.modules.length}</TabsTrigger>
          <TabsTrigger value="users">Used by {e.dependents.length}</TabsTrigger>
          <TabsTrigger value="libs">Libraries {e.libraries.length}</TabsTrigger>
        </TabsList>
        <TabsContent value="deps" className="mt-3">
          <EdgeList edges={e.modules} empty="No module dependencies." targetOf={(x) => x.to} modules={modules} onSelect={onSelect} />
          {e.unresolved.length > 0 && (
            <div className="mt-4">
              <SectionTitle count={e.unresolved.length}>Could not resolve</SectionTitle>
              <ul className="space-y-1.5">
                {e.unresolved.map((x) => (
                  <EdgeRow key={x.id} edge={x} target={x.notation} />
                ))}
              </ul>
            </div>
          )}
        </TabsContent>
        <TabsContent value="users" className="mt-3">
          <EdgeList edges={e.dependents} empty="No module depends on this one." targetOf={(x) => x.from} modules={modules} onSelect={onSelect} />
        </TabsContent>
        <TabsContent value="libs" className="mt-3">
          {e.libraries.length === 0 ? (
            <p className="text-xs text-muted-foreground">No external libraries.</p>
          ) : (
            <ul className="space-y-1.5">
              {e.libraries.map((x) => (
                <EdgeRow key={x.id} edge={x} target={x.to} onTarget={() => onSelect({ type: 'library', id: x.to })} />
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>

      <div>
        <SectionTitle count={m.plugins.length}>Plugins</SectionTitle>
        {m.plugins.length === 0 ? (
          <p className="text-xs text-muted-foreground">No plugins applied.</p>
        ) : (
          <ul className="space-y-1.5">
            {m.plugins.map((p) => (
              <li key={p.id} className="rounded-md border px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs" title={p.id}>
                    {p.id}
                  </code>
                  {p.confidence === 'inferred' && (
                    <Badge variant="outline" className="text-[10px]">
                      inferred
                    </Badge>
                  )}
                </div>
                {p.via && (
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={p.via.map((v) => v.name).join(' → ')}>
                    applied by <span className="font-mono">{p.via.at(-1)!.name}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EdgeList({
  edges,
  empty,
  targetOf,
  modules,
  onSelect,
}: {
  edges: DependencyEdge[];
  empty: string;
  targetOf: (e: DependencyEdge) => string;
  modules: Map<string, Module>;
  onSelect: (s: Selection) => void;
}) {
  if (!edges.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  const sorted = [...edges].sort((a, b) => targetOf(a).localeCompare(targetOf(b)) || a.configuration.localeCompare(b.configuration));
  return (
    <ul className="space-y-1.5">
      {sorted.map((x) => {
        const id = targetOf(x);
        return <EdgeRow key={x.id} edge={x} target={moduleLabel(modules.get(id), id)} onTarget={() => onSelect({ type: 'module', id })} />;
      })}
    </ul>
  );
}

function LinkDetails({
  model,
  id,
  links,
  modules,
  onSelect,
  onNode,
  diNav,
}: {
  model: ProjectModel;
  id: string;
  links: Map<string, ModuleLink>;
  modules: Map<string, Module>;
  onSelect: (s: Selection) => void;
  onNode: (id: string) => void;
  diNav: DiNav;
}) {
  const link = links.get(id);
  const [from, to] = link ? [link.from, link.to] : id.slice(2).split('->');
  const edges = link?.edges ?? model.edges.filter((e) => e.from === from && e.to === to);
  const codeUse = useMemo(() => moduleCodeUse(model, from!, to!), [model, from, to]);
  return (
    <div className="space-y-4" data-testid="link-details">
      <div className="flex flex-wrap items-center gap-2 font-mono text-sm font-semibold">
        <button type="button" className="hover:underline" onClick={() => onSelect({ type: 'module', id: from! })}>
          {moduleLabel(modules.get(from!), from!)}
        </button>
        <ArrowRight className="size-4 text-muted-foreground" />
        <button type="button" className="hover:underline" onClick={() => onSelect({ type: 'module', id: to! })}>
          {moduleLabel(modules.get(to!), to!)}
        </button>
      </div>
      <SectionTitle count={edges.length}>Declarations</SectionTitle>
      <ul className="space-y-3">
        {edges.map((e) => (
          <li key={e.id} className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{e.configuration}</code>
              <span className="text-muted-foreground">{e.notation}</span>
              {e.confidence === 'inferred' && <Badge variant="outline">inferred</Badge>}
            </div>
            <EvidenceLine ev={e.evidence} />
            {e.conditions?.length ? <p className="text-xs text-muted-foreground">Only when: {e.conditions.join(' and ')}</p> : null}
            {e.via?.length ? <ViaChain via={e.via} /> : null}
          </li>
        ))}
      </ul>
      {model.code && <ModuleLinkCodeUse model={model} edges={codeUse} from={from!} to={to!} onNode={onNode} />}
      {model.di && <ModuleLinkDiUse model={model} from={from!} to={to!} visible={diNav.visible} onNode={diNav.onNode} />}
    </div>
  );
}

function LibraryDetails({ model, id, modules, onSelect }: { model: ProjectModel; id: string; modules: Map<string, Module>; onSelect: (s: Selection) => void }) {
  const lib = model.libraries.find((l) => l.id === id);
  const usage = useMemo(() => libraryUsage(model).get(id) ?? [], [model, id]);
  if (!lib) return <Nothing />;
  return (
    <div className="space-y-4" data-testid="library-details">
      <div>
        <h2 className="font-mono text-base font-semibold break-all">{lib.id}</h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {lib.versions.length > 1 ? (
            <Badge variant="destructive">{lib.versions.length} different versions</Badge>
          ) : lib.versions[0] ? (
            <Badge variant="outline">{lib.versions[0]}</Badge>
          ) : (
            <Badge variant="outline" title="No version written; it may come from a BOM or platform">
              version from a platform/BOM
            </Badge>
          )}
        </div>
      </div>
      {lib.versions.length > 1 && (
        <p className="text-xs text-muted-foreground">
          Declared versions: <span className="font-mono">{lib.versions.join(', ')}</span>. Gradle resolves one of them; check that it is the one you expect.
        </p>
      )}
      {lib.aliases.length > 0 && (
        <div>
          <SectionTitle>Catalog aliases</SectionTitle>
          <ul className="space-y-1 font-mono text-xs">
            {lib.aliases.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <SectionTitle count={new Set(usage.map((u) => u.from)).size}>Used by</SectionTitle>
        <ul className="space-y-1.5">
          {usage.map((u) => (
            <EdgeRow key={u.id} edge={u} target={moduleLabel(modules.get(u.from), u.from)} onTarget={() => onSelect({ type: 'module', id: u.from })} />
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Production coupling numbers for a module, and whether it sits in a module cycle. */
function ModuleMetricsFacts({ model, id }: { model: ProjectModel; id: string }) {
  const ins = insightsOf(model);
  const mm = ins.metrics.modules.find((x) => x.id === id);
  const cycle = ins.cycles.modules.find((c) => c.nodes.includes(id));
  if (!mm) return null;
  return (
    <div data-testid="module-metrics-facts">
      <SectionTitle>Metrics (production code)</SectionTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <Fact label="Fan-in / fan-out">
          {mm.fanIn} / {mm.fanOut}
        </Fact>
        <Fact label="Instability">{mm.instability === undefined ? '–' : mm.instability.toFixed(2)}</Fact>
        <Fact label="Depth">{mm.depth}</Fact>
        <Fact label="Affects">{count(mm.dependents, 'module')} directly or indirectly</Fact>
        {cycle && (
          <Fact label="Cycle">
            <span className="text-destructive">In a cycle of {cycle.nodes.length} modules</span>
          </Fact>
        )}
      </dl>
    </div>
  );
}
