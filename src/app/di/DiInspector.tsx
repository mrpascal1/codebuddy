import { useMemo, useState } from 'react';
import { ArrowRight, Boxes, ChevronRight, CircleAlert, Crosshair, Layers, Shapes, Syringe } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import type { DiBinding, DiContainer, DiNeed } from '@/core/di/model';
import { bindingCategory, bindingLabel, bindingNodeId, containerNodeId, diIndex, moduleDiUse, type DiIndex, type DiLink } from '@/core/graph/diGraph';
import type { ProjectModel } from '@/core/model';
import { useTheme } from '@/app/theme/ThemeProvider';
import { EvidenceLine, KindDot, SectionTitle } from '@/app/workspace/parts';
import { BINDING_KIND_LABEL, CONTAINER_LABEL, diColor } from './diStyle';

/** Where a DI selection can lead. */
export interface DiNav {
  /** A DI node: `b:<i>`, `c:<container>`, `m:<key>`, `n:<fw>:<key>`. */
  onNode: (id: string) => void;
  /** Show only what is in a container (Bindings level). */
  onScope: (containerId: string) => void;
  onFocus: (id: string) => void;
  /** A class in the Code tab. */
  onClass: (classIndex: number) => void;
  onModule: (id: string) => void;
  /** Bindings the current filter shows; others are left out of every list. */
  visible: ReadonlySet<number>;
}

const LINK_TEXT: Record<string, string> = {
  needs: 'needs',
  'child-of': 'child of',
  'installed-in': 'installed in',
  includes: 'includes',
  replaces: 'replaces',
  'depends-on': 'depends on',
  loads: 'loads',
};

const FW_TEXT = { dagger: 'Dagger / Hilt', koin: 'Koin' };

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

function filePath(model: ProjectModel, fi: number | undefined) {
  return fi === undefined ? undefined : model.code?.files[fi]?.path;
}

function BindingButton({ idx, i, onNode, hint = true }: { idx: DiIndex; i: number; onNode: (id: string) => void; hint?: boolean }) {
  const { theme } = useTheme();
  const b = idx.di.bindings[i]!;
  const cat = bindingCategory(b.kind);
  const where = b.container ? idx.container.get(b.container)?.name : undefined;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className={cn('size-2 shrink-0 rounded-[3px] border-[1.5px]', cat === 'site' && 'border-dashed')} style={{ borderColor: diColor(cat, theme) }} aria-hidden="true" />
      <button type="button" onClick={() => onNode(bindingNodeId(i))} className={cn('truncate text-left font-mono text-xs hover:underline', cat === 'site' && 'italic')} title={b.key || b.label}>
        {bindingLabel(b)}
      </button>
      {hint && where && <span className="truncate font-mono text-[10px] text-muted-foreground">in {where}</span>}
    </span>
  );
}

/** One need: what is asked for and what answers it, expandable to the line asking for it. */
function NeedRow({ model, idx, b, n, visible, onNode }: { model: ProjectModel; idx: DiIndex; b: DiBinding; n: DiNeed; visible: ReadonlySet<number>; onNode: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const targets = n.targets.filter((t) => visible.has(t));
  const type = n.wrapper ? `${n.wrapper}<${n.type}>` : n.type;
  return (
    <li className="rounded-md border bg-card" data-testid="di-need">
      <div className="flex items-start gap-1 px-1 py-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Hide where it is asked for' : 'Show where it is asked for'}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        </button>
        <div className="min-w-0 flex-1 space-y-1 py-0.5">
          <p className="truncate font-mono text-xs" title={n.key}>
            {n.name && <span className="text-muted-foreground">{n.name}: </span>}
            {type}
            {n.qualifier && <span className="text-muted-foreground"> @{n.qualifier}</span>}
          </p>
          {targets.length ? (
            <ul className="space-y-0.5">
              {targets.map((t) => (
                <li key={t} className="flex items-center gap-1 text-xs">
                  <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                  <BindingButton idx={idx} i={t} onNode={onNode} />
                </li>
              ))}
            </ul>
          ) : n.builtin ? (
            <p className="text-[11px] text-muted-foreground">Provided by {n.builtin}</p>
          ) : (
            <p className="flex items-center gap-1 text-[11px] text-destructive">
              <CircleAlert className="size-3 shrink-0" /> No provider found in the project
            </p>
          )}
        </div>
        {targets.length > 1 && (
          <Badge variant="outline" className="mt-0.5 text-[10px]" title="Several bindings provide this type, e.g. one per flavor or a test replacement">
            {targets.length} providers
          </Badge>
        )}
      </div>
      {open && (
        <div className="border-t px-3 py-2">
          <EvidenceLine ev={{ file: filePath(model, b.file) ?? '', line: n.line, text: n.text }} />
        </div>
      )}
    </li>
  );
}

function NeededByList({ model, idx, refs, onNode, empty }: { model: ProjectModel; idx: DiIndex; refs: [number, number][]; onNode: (id: string) => void; empty: string }) {
  if (!refs.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {refs.slice(0, 200).map(([bi, ni]) => {
        const b = idx.di.bindings[bi]!;
        const n = b.needs[ni]!;
        return (
          <li key={`${bi}:${ni}`} className="space-y-1 rounded-md border px-2.5 py-1.5" data-testid="di-needed-by">
            <BindingButton idx={idx} i={bi} onNode={onNode} />
            <EvidenceLine ev={{ file: filePath(model, b.file) ?? '', line: n.line, text: n.text }} />
          </li>
        );
      })}
      {refs.length > 200 && <li className="text-xs text-muted-foreground">…and {refs.length - 200} more</li>}
    </ul>
  );
}

function Header({ title, sub, italic, children }: { title: string; sub?: string; italic?: boolean; children?: React.ReactNode }) {
  return (
    <div>
      <h2 className={cn('font-mono text-base font-semibold break-all', italic && 'italic')}>{title}</h2>
      {sub && <p className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">{sub}</p>}
      {children}
    </div>
  );
}

/** Details for a DI node: a binding, a container, a type nothing provides, or a framework-provided type. */
export function DiNodeDetails({ model, id, nav }: { model: ProjectModel; id: string; nav: DiNav }) {
  const idx = diIndex(model);
  if (!idx) return null;
  if (id.startsWith('b:')) return <BindingDetails model={model} idx={idx} i={Number(id.slice(2))} nav={nav} />;
  if (id.startsWith('c:')) {
    const c = idx.container.get(id.slice(2));
    return c ? <ContainerDetails model={model} idx={idx} c={c} nav={nav} /> : null;
  }
  return <TypeDetails model={model} idx={idx} id={id} nav={nav} />;
}

function BindingDetails({ model, idx, i, nav }: { model: ProjectModel; idx: DiIndex; i: number; nav: DiNav }) {
  const b = idx.di.bindings[i];
  if (!b) return null;
  const file = model.code?.files[b.file];
  const container = b.container ? idx.container.get(b.container) : undefined;
  const neededBy = (idx.neededBy[i] ?? []).filter(([bi]) => nav.visible.has(bi));
  const isSite = b.role === 'consumer';
  const cls = b.class !== undefined ? model.code?.classes[b.class] : undefined;
  return (
    <div className="space-y-4" data-testid="di-details" data-node={bindingNodeId(i)}>
      <Header title={bindingLabel(b)} sub={b.key && !b.key.startsWith('?') ? b.key : undefined} italic={isSite}>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{BINDING_KIND_LABEL[b.kind]}</Badge>
          {b.frameworks.map((f) => (
            <Badge key={f} variant="outline">
              {FW_TEXT[f]}
            </Badge>
          ))}
          {b.inferredFramework && (
            <Badge variant="outline" title="Uses JSR-330 annotations (@Inject, @Singleton); the framework was decided from the Gradle dependencies of neighbouring modules">
              framework inferred
            </Badge>
          )}
          {b.scope && <Badge variant="secondary">{b.scope}</Badge>}
          {b.multibinding && <Badge variant="secondary">into {b.multibinding === 'set' ? 'a set' : 'a map'}</Badge>}
          {file && file.sourceSet !== 'main' && <Badge variant="secondary">src/{file.sourceSet}</Badge>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => nav.onFocus(bindingNodeId(i))}>
            <Crosshair data-icon="inline-start" /> Focus graph on this binding
          </Button>
          {b.class !== undefined && (
            <Button variant="outline" size="sm" onClick={() => nav.onClass(b.class!)} data-testid="di-show-class">
              <Shapes data-icon="inline-start" /> Show class in Code
            </Button>
          )}
        </div>
      </Header>
      {file && <EvidenceLine ev={{ file: file.path, line: b.line, text: b.text }} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        {container && (
          <Fact label="In">
            <button type="button" className="inline-flex items-center gap-1.5 font-mono hover:underline" onClick={() => nav.onNode(containerNodeId(container.id))}>
              <Boxes className="size-3 text-muted-foreground" /> {container.name}
            </button>
          </Fact>
        )}
        {file && (
          <Fact label="Module">
            <ModuleChip model={model} id={file.module} onModule={nav.onModule} />
          </Fact>
        )}
        {cls && b.member && <Fact label="Declared in">{<span className="font-mono">{`${cls.name}.${b.member}`}</span>}</Fact>}
        {b.alsoKeys?.length ? <Fact label="Also bound as">{<span className="font-mono break-all">{b.alsoKeys.map(shortKey).join(', ')}</span>}</Fact> : null}
      </dl>
      <Tabs defaultValue={b.needs.length || isSite ? 'needs' : 'by'}>
        <TabsList className="w-full">
          <TabsTrigger value="needs" className="flex-1" data-testid="di-tab-needs">
            Needs {b.needs.length}
          </TabsTrigger>
          {!isSite && (
            <TabsTrigger value="by" className="flex-1" data-testid="di-tab-needed-by">
              Needed by {neededBy.length}
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="needs" className="mt-3">
          {b.needs.length ? (
            <ul className="space-y-1.5">
              {b.needs.map((n, ni) => (
                <NeedRow key={ni} model={model} idx={idx} b={b} n={n} visible={nav.visible} onNode={nav.onNode} />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Needs nothing injected.</p>
          )}
        </TabsContent>
        {!isSite && (
          <TabsContent value="by" className="mt-3">
            <NeededByList model={model} idx={idx} refs={neededBy} onNode={nav.onNode} empty="Nothing in the scanned code asks for it. It may be used by generated code, or not at all." />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

/** `com.x.Foo<com.y.Bar>@Named(x)` → `Foo<Bar> @Named(x)`. */
function shortKey(key: string): string {
  const [type, q] = key.split('@') as [string, string | undefined];
  const short = type.replace(/[\w.]+/g, (s) => {
    const segs = s.split('.');
    const i = segs.findIndex((x) => /^[A-Z]/.test(x));
    return i < 0 ? s : segs.slice(i).join('.');
  });
  return q ? `${short} @${q}` : short;
}

function ContainerDetails({ model, idx, c, nav }: { model: ProjectModel; idx: DiIndex; c: DiContainer; nav: DiNav }) {
  const inside = (idx.bindingsIn.get(c.id) ?? []).filter((i) => nav.visible.has(i));
  const kids = idx.children.get(c.id) ?? [];
  const incoming = useMemo(() => idx.di.containers.flatMap((o) => o.links.filter((l) => l.to === c.id).map((l) => ({ from: o, kind: l.kind }))), [idx, c.id]);
  const file = filePath(model, c.file);
  const parent = c.parent ? idx.container.get(c.parent) : undefined;
  const providers = inside.filter((i) => idx.di.bindings[i]!.role === 'provider');
  const sites = inside.filter((i) => idx.di.bindings[i]!.role === 'consumer');
  return (
    <div className="space-y-4" data-testid="di-details" data-node={containerNodeId(c.id)}>
      <Header title={c.name} sub={c.fqn}>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{CONTAINER_LABEL[c.kind]}</Badge>
          <Badge variant="outline">{FW_TEXT[c.framework]}</Badge>
          {c.test && <Badge variant="secondary">test</Badge>}
          {c.configuration && <Badge variant="secondary" title="Loaded automatically by the Koin compiler plugin / @KoinApplication">@Configuration</Badge>}
          {c.scopes?.map((s) => (
            <Badge key={s} variant="secondary">
              @{s}
            </Badge>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => nav.onScope(c.id)} data-testid="di-show-bindings">
            <Layers data-icon="inline-start" /> Show its bindings
          </Button>
          <Button variant="outline" size="sm" onClick={() => nav.onFocus(containerNodeId(c.id))}>
            <Crosshair data-icon="inline-start" /> Focus
          </Button>
          {c.class !== undefined && (
            <Button variant="outline" size="sm" onClick={() => nav.onClass(c.class!)}>
              <Shapes data-icon="inline-start" /> Show class in Code
            </Button>
          )}
        </div>
      </Header>
      {file && <EvidenceLine ev={{ file, line: c.line ?? 0, text: '' }} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        {parent && (
          <Fact label="Inside">
            <button type="button" className="font-mono hover:underline" onClick={() => nav.onNode(containerNodeId(parent.id))}>
              {parent.name}
            </button>
          </Fact>
        )}
        {c.module && (
          <Fact label="Module">
            <ModuleChip model={model} id={c.module} onModule={nav.onModule} />
          </Fact>
        )}
        {c.scans?.length ? <Fact label="Scans">{<span className="font-mono break-all">{c.scans.join(', ')}</span>}</Fact> : null}
        {c.kind === 'hilt-component' && !c.file && <Fact label="Defined by">Hilt</Fact>}
      </dl>
      {(c.links.length > 0 || incoming.length > 0 || kids.length > 0) && (
        <div>
          <SectionTitle count={c.links.length + incoming.length}>Declared links</SectionTitle>
          <ul className="space-y-1 text-xs">
            {c.links.map((l, k) => (
              <li key={`o${k}`} className="flex items-center gap-1.5">
                <span className="text-muted-foreground">{LINK_TEXT[l.kind]}</span>
                <ContainerButton idx={idx} id={l.to} onNode={nav.onNode} />
              </li>
            ))}
            {incoming.map((l, k) => (
              <li key={`i${k}`} className="flex items-center gap-1.5">
                <ContainerButton idx={idx} id={l.from.id} onNode={nav.onNode} />
                <span className="text-muted-foreground">{LINK_TEXT[l.kind]} this</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <SectionTitle count={providers.length}>Provides</SectionTitle>
        {providers.length ? (
          <ul className="space-y-1">
            {providers.map((i) => (
              <li key={i}>
                <BindingButton idx={idx} i={i} onNode={nav.onNode} hint={false} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{kids.length ? 'Nothing directly; see the containers inside it.' : 'Nothing.'}</p>
        )}
      </div>
      {sites.length > 0 && (
        <div>
          <SectionTitle count={sites.length}>Injects into</SectionTitle>
          <ul className="space-y-1">
            {sites.map((i) => (
              <li key={i}>
                <BindingButton idx={idx} i={i} onNode={nav.onNode} hint={false} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ContainerButton({ idx, id, onNode }: { idx: DiIndex; id: string; onNode: (id: string) => void }) {
  const c = idx.container.get(id);
  return (
    <button type="button" className="inline-flex min-w-0 items-center gap-1 font-mono hover:underline" onClick={() => onNode(containerNodeId(id))}>
      <Boxes className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{c?.name ?? id}</span>
    </button>
  );
}

/** A type nothing in the project provides (`m:`), or one the framework provides (`n:`). */
function TypeDetails({ model, idx, id, nav }: { model: ProjectModel; idx: DiIndex; id: string; nav: DiNav }) {
  const builtin = id.startsWith('n:') ? id.slice(2, id.indexOf(':', 2)) : undefined;
  const key = builtin ? id.slice(id.indexOf(':', 2) + 1) : id.slice(2);
  const refs = useMemo(() => {
    const out: [number, number][] = [];
    idx.di.bindings.forEach((b, bi) => nav.visible.has(bi) && b.needs.forEach((n, ni) => n.key === key && (builtin ? n.builtin === builtin : !n.builtin) && out.push([bi, ni])));
    return out;
  }, [idx, key, builtin, nav.visible]);
  const first = refs[0] ? idx.di.bindings[refs[0][0]]!.needs[refs[0][1]]! : undefined;
  const untypedKoin = idx.di.bindings.filter((b) => b.key.startsWith('?')).length;
  return (
    <div className="space-y-4" data-testid="di-details" data-node={id}>
      <Header title={first ? `${first.type}${first.qualifier ? ` @${first.qualifier}` : ''}` : shortKey(key)} sub={key}>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {builtin ? (
            <Badge variant="outline">Provided by {builtin}</Badge>
          ) : (
            <Badge variant="destructive" className="gap-1">
              <CircleAlert /> No provider found
            </Badge>
          )}
        </div>
      </Header>
      {builtin ? (
        <p className="text-xs text-muted-foreground">{builtin} provides this type itself, so the project doesn't need a binding for it.</p>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="di-missing-help">
          Nothing in the scanned code provides this type{first?.qualifier ? ' with this qualifier' : ''} under the current filters. It may come from a library, from generated code, from a
          source set that is filtered out, or from a binding CodeBuddy can't read without running the build.
          {untypedKoin > 0 && ` ${untypedKoin} Koin definition${untypedKoin === 1 ? ' has' : 's have'} no written type; one of them may provide it.`}
        </p>
      )}
      <div>
        <SectionTitle count={refs.length}>Needed by</SectionTitle>
        <NeededByList model={model} idx={idx} refs={refs} onNode={nav.onNode} empty="Nothing." />
      </div>
    </div>
  );
}

/** Details for an arrow of the DI view: every need it stands for, or the declared links between two containers. */
export function DiLinkDetails({ model, link, label, nav }: { model: ProjectModel; link: DiLink | undefined; label: (id: string) => string; nav: DiNav }) {
  const idx = diIndex(model);
  if (!link || !idx) return null;
  const declared = link.kinds.filter((k) => k !== 'needs');
  return (
    <div className="space-y-4" data-testid="di-link-details">
      <div>
        <h2 className="flex flex-wrap items-center gap-1.5 font-mono text-sm font-semibold">
          <button type="button" className="hover:underline" onClick={() => nav.onNode(link.from)}>
            {label(link.from)}
          </button>
          <ArrowRight className="size-3.5 text-muted-foreground" />
          <button type="button" className="hover:underline" onClick={() => nav.onNode(link.to)}>
            {label(link.to)}
          </button>
        </h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {declared.map((k) => (
            <Badge key={k} variant="secondary">
              {LINK_TEXT[k]}
            </Badge>
          ))}
          {link.needs.length > 0 && <Badge variant="outline">{link.needs.length === 1 ? '1 need' : `${link.needs.length} needs`}</Badge>}
          {link.inferred && (
            <Badge variant="outline" title="Several bindings provide this type (e.g. one per flavor); each gets an arrow">
              inferred
            </Badge>
          )}
        </div>
      </div>
      {link.needs.length > 0 && (
        <div>
          <SectionTitle count={link.needs.length}>Needs</SectionTitle>
          <ul className="space-y-1.5">
            {link.needs.slice(0, 200).map(([bi, ni]) => {
              const b = idx.di.bindings[bi]!;
              const n = b.needs[ni]!;
              return (
                <li key={`${bi}:${ni}`} className="space-y-1 rounded-md border px-2.5 py-1.5">
                  <p className="flex flex-wrap items-center gap-1 text-xs">
                    <BindingButton idx={idx} i={bi} onNode={nav.onNode} hint={false} />
                    <span className="text-muted-foreground">needs</span>
                    <span className="font-mono">
                      {n.wrapper ? `${n.wrapper}<${n.type}>` : n.type}
                      {n.qualifier && ` @${n.qualifier}`}
                    </span>
                  </p>
                  <EvidenceLine ev={{ file: filePath(model, b.file) ?? '', line: n.line, text: n.text }} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "In DI" section of the module-link inspector: bindings in one module that get what they need from the other. */
export function ModuleLinkDiUse({ model, from, to, visible, onNode }: { model: ProjectModel; from: string; to: string; visible: ReadonlySet<number>; onNode: (id: string) => void }) {
  const idx = diIndex(model);
  const uses = useMemo(() => moduleDiUse(model, from, to).filter((u) => visible.has(u.binding) && visible.has(u.target)), [model, from, to, visible]);
  if (!idx || !idx.di.bindings.length) return null;
  const name = (id: string) => model.modules.find((m) => m.id === id)?.path ?? id;
  return (
    <div data-testid="link-di-use">
      <SectionTitle count={uses.length}>In DI</SectionTitle>
      {uses.length ? (
        <ul className="space-y-1.5">
          {uses.slice(0, 100).map((u) => {
            const b = idx.di.bindings[u.binding]!;
            const n = b.needs[u.need]!;
            return (
              <li key={`${u.binding}:${u.need}:${u.target}`} className="space-y-1 rounded-md border px-2.5 py-1.5">
                <p className="flex flex-wrap items-center gap-1 text-xs">
                  <BindingButton idx={idx} i={u.binding} onNode={onNode} hint={false} />
                  <ArrowRight className="size-3 text-muted-foreground" />
                  <BindingButton idx={idx} i={u.target} onNode={onNode} hint={false} />
                </p>
                <EvidenceLine ev={{ file: filePath(model, b.file) ?? '', line: n.line, text: n.text }} />
              </li>
            );
          })}
          {uses.length > 100 && <li className="text-xs text-muted-foreground">…and {uses.length - 100} more</li>}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          No binding in {name(from)} gets anything injected from {name(to)}.
        </p>
      )}
    </div>
  );
}

/** DI section of the class inspector: what the class provides and receives. */
export function ClassDiSection({ model, classIndex, visible, onNode }: { model: ProjectModel; classIndex: number; visible: ReadonlySet<number>; onNode: (id: string) => void }) {
  const idx = diIndex(model);
  const list = (idx?.bindingsOfClass.get(classIndex) ?? []).filter((i) => visible.has(i));
  if (!idx || !list.length) return null;
  return (
    <div data-testid="class-di">
      <SectionTitle count={list.length}>Dependency injection</SectionTitle>
      <ul className="space-y-1.5">
        {list.map((i) => {
          const b = idx.di.bindings[i]!;
          return (
            <li key={i} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
              <Syringe className="size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <BindingButton idx={idx} i={i} onNode={onNode} />
                <p className="text-[11px] text-muted-foreground">
                  {BINDING_KIND_LABEL[b.kind]} · needs {b.needs.length}
                  {b.role === 'provider' && ` · needed by ${idx.neededBy[i]!.filter(([x]) => visible.has(x)).length}`}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
