import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, Crosshair, Download, Ellipsis, FolderOpen, Library, Network, RefreshCw, Search, Shapes, Syringe, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { codeGraph, codeIndex, levelCounts, packageNodeId, shortPackage, type CodeLevel, type CodeScope, type FocusSpec } from '@/core/graph/codeGraph';
import { bindingLabel, diGraph, diIndex, diLevelCounts, diVisibility, type DiLevel, type DiScope } from '@/core/graph/diGraph';
import { buildLogicIds, moduleGraph, variantChoices, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { createSnapshot, snapshotFileName } from '@/core/snapshot';
import { ModuleGraphCanvas } from '@/app/graph/ModuleGraphCanvas';
import { CodeTree } from '@/app/code/CodeTree';
import { CodeView } from '@/app/code/CodeView';
import { DiTree } from '@/app/di/DiTree';
import { DiView } from '@/app/di/DiView';
import type { DiNav } from '@/app/di/DiInspector';
import { CommandPalette, type WorkspaceView } from './CommandPalette';
import { FilterPopover } from './FilterPopover';
import { GraphLegend } from './GraphLegend';
import { Inspector, type Selection } from './Inspector';
import { LibrariesView } from './LibrariesView';
import { ModuleTree } from './ModuleTree';
import { ProblemsView } from './ProblemsView';

type Focus = FocusSpec;

interface Props {
  model: ProjectModel;
  initialFilter: GraphFilter;
  /** Where the model came from, for the status bar. */
  origin: string;
  onRescan?: (filter: GraphFilter) => void;
  onClose: () => void;
}

export function Workspace({ model, initialFilter, origin, onRescan, onClose }: Props) {
  const [view, setView] = useState<WorkspaceView>('modules');
  const [filter, setFilter] = useState(initialFilter);
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [codeLevel, setCodeLevel] = useState<CodeLevel>('package');
  const [codeScope, setCodeScope] = useState<CodeScope | undefined>(undefined);
  const [codeFocus, setCodeFocus] = useState<Focus | null>(null);
  const [diLevel, setDiLevel] = useState<DiLevel>('containers');
  const [diScope, setDiScope] = useState<DiScope | undefined>(undefined);
  const [diFocus, setDiFocus] = useState<Focus | null>(null);

  const choices = useMemo(() => variantChoices(model), [model]);
  const graph = useMemo(() => moduleGraph(model, filter, focus ?? undefined), [model, filter, focus]);
  const links = useMemo(() => new Map(graph.links.map((l) => [l.id, l])), [graph]);
  const code = useMemo(() => codeGraph(model, filter, codeLevel, codeScope, codeFocus ?? undefined), [model, filter, codeLevel, codeScope, codeFocus]);
  const codeLinks = useMemo(() => new Map(code.links.map((l) => [l.id, l])), [code]);
  const counts = useMemo(() => levelCounts(model, filter), [model, filter]);
  // The DI graph is only built while its tab is open.
  const di = useMemo(
    () => (view === 'di' ? diGraph(model, filter, diLevel, diFocus ? undefined : diScope, diFocus ?? undefined) : { nodes: [], links: [], groups: [] }),
    [view, model, filter, diLevel, diScope, diFocus],
  );
  const diLinks = useMemo(() => new Map(di.links.map((l) => [l.id, l])), [di]);
  const diCounts = useMemo(() => diLevelCounts(model, filter), [model, filter]);
  const diVisible = useMemo(() => diVisibility(model, filter).bindings, [model, filter]);
  const problemCount = model.diagnostics.filter((d) => d.severity !== 'info').length;

  const codeLabel = useCallback(
    (id: string) => {
      const n = code.nodes.find((x) => x.id === id);
      if (n) return n.label;
      const idx = codeIndex(model);
      if (!idx) return id;
      if (id.startsWith('c:')) return idx.code.classes[Number(id.slice(2))]?.name ?? id;
      if (id.startsWith('f:')) {
        const p = idx.code.files[Number(id.slice(2))]?.path ?? id;
        return p.slice(p.lastIndexOf('/') + 1);
      }
      if (id.startsWith('p:')) return shortPackage(idx, id.slice(id.indexOf('|') + 1));
      return id.slice(2) || 'Unknown package';
    },
    [code, model],
  );

  const diLabel = useCallback(
    (id: string) => {
      const n = di.nodes.find((x) => x.id === id);
      if (n) return n.label;
      const idx = diIndex(model);
      if (!idx) return id;
      if (id.startsWith('b:')) {
        const b = idx.di.bindings[Number(id.slice(2))];
        return b ? bindingLabel(b) : id;
      }
      if (id.startsWith('c:')) return idx.container.get(id.slice(2))?.name ?? id;
      if (id.startsWith('n:')) return id.slice(id.indexOf(':', 2) + 1);
      return id.slice(2);
    },
    [di, model],
  );

  const exportSnapshot = useCallback(() => {
    const blob = new Blob([JSON.stringify(createSnapshot(model, { filter }), null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: snapshotFileName(model) });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, [model, filter]);

  const selectModule = useCallback((id: string) => {
    setSelection({ type: 'module', id });
    setView('modules');
  }, []);

  /** Shows a code node: switches to its level and narrows the view to its package so it is drawn. */
  const openCodeNode = useCallback(
    (id: string) => {
      const idx = codeIndex(model);
      setView('code');
      setSelection({ type: 'code', id });
      if (!idx || id.startsWith('x:')) return;
      // Keep the current focus when the node is already part of it.
      if (codeFocus && code.nodes.some((n) => n.id === id)) return;
      setCodeFocus(null);
      if (id.startsWith('p:')) {
        setCodeLevel('package');
        setCodeScope(undefined);
        return;
      }
      const c = id.startsWith('c:') ? idx.code.classes[Number(id.slice(2))] : idx.code.classes[idx.classesOfFile[Number(id.slice(2))]?.[0] ?? -1];
      const file = id.startsWith('f:') ? idx.code.files[Number(id.slice(2))] : undefined;
      setCodeLevel(id.startsWith('c:') ? 'class' : 'file');
      if (c) setCodeScope({ module: c.module, package: c.package });
      else if (file) setCodeScope({ module: file.module, package: file.package });
    },
    [model, code, codeFocus],
  );

  /** Shows a DI node: switches to the level it lives on and, for a binding, narrows to its container. */
  const openDiNode = useCallback(
    (id: string) => {
      setView('di');
      setSelection({ type: 'di', id });
      if (diFocus && di.nodes.some((n) => n.id === id)) return;
      setDiFocus(null);
      if (id.startsWith('c:')) {
        setDiLevel('containers');
        setDiScope(undefined);
        return;
      }
      setDiLevel('bindings');
      if (id.startsWith('b:')) {
        const b = model.di?.bindings[Number(id.slice(2))];
        setDiScope(b?.container ? { container: b.container } : undefined);
      }
    },
    [model, di, diFocus],
  );

  const diNav = useMemo<DiNav>(
    () => ({
      onNode: openDiNode,
      onScope: (container) => {
        setView('di');
        setDiFocus(null);
        setDiLevel('bindings');
        setDiScope({ container });
      },
      onFocus: (id) => {
        setView('di');
        setDiLevel(id.startsWith('c:') ? 'containers' : 'bindings');
        setDiFocus({ id, depth: 1, direction: 'both' });
        setSelection({ type: 'di', id });
      },
      onClass: (ci) => openCodeNode(`c:${ci}`),
      onModule: (id) => {
        setSelection({ type: 'module', id });
        setView('modules');
      },
      visible: diVisible,
    }),
    [openDiNode, openCodeNode, diVisible],
  );

  const changeDiLevel = useCallback(
    (l: DiLevel) => {
      setDiLevel(l);
      setDiFocus(null);
      if (selection?.type === 'di-link' || (selection?.type === 'di' && (l === 'containers') !== selection.id.startsWith('c:'))) setSelection(null);
    },
    [selection],
  );

  const showModuleCode = useCallback((moduleId: string) => {
    setView('code');
    setCodeFocus(null);
    setCodeScope({ module: moduleId });
    setSelection({ type: 'module', id: moduleId });
  }, []);

  const changeLevel = useCallback(
    (l: CodeLevel) => {
      setCodeLevel(l);
      // A focused node belongs to one level; carry the focus over only when it maps cleanly.
      setCodeFocus(null);
      if (selection?.type === 'code' || selection?.type === 'code-link') setSelection(null);
    },
    [selection],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('[role="dialog"],[role="listbox"],[role="menu"]'))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') setView('modules');
      else if (e.key === '2') setView('code');
      else if (e.key === '3') setView('di');
      else if (e.key === '4') setView('libraries');
      else if (e.key === '5') setView('problems');
      else if (e.key === 'Escape') {
        if (view === 'code' && codeFocus) setCodeFocus(null);
        else if (view === 'di' && diFocus) setDiFocus(null);
        else if (view === 'modules' && focus) setFocus(null);
        else setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus, codeFocus, diFocus, view]);

  // "Modules" means project modules everywhere in the UI: not root projects, not build-logic builds.
  const logic = useMemo(() => buildLogicIds(model), [model]);
  const projectModules = model.modules.filter((m) => m.kind !== 'root' && !logic.has(m.id)).length;
  const logicModules = model.modules.filter((m) => m.kind !== 'root' && logic.has(m.id)).length;
  const moduleEdges = model.edges.filter((e) => e.target === 'module').length;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="workspace">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-sm font-semibold" data-testid="project-name">
            {model.name}
          </h1>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {projectModules} modules
          </Badge>
        </div>
        <Tabs value={view} onValueChange={(v) => setView(v as WorkspaceView)}>
          <TabsList>
            <TabsTrigger value="modules" data-testid="tab-modules">
              <Network /> Modules
            </TabsTrigger>
            <TabsTrigger value="code" data-testid="tab-code">
              <Shapes /> Code
            </TabsTrigger>
            <TabsTrigger value="di" data-testid="tab-di">
              <Syringe /> DI
            </TabsTrigger>
            <TabsTrigger value="libraries" data-testid="tab-libraries">
              <Library /> Libraries
            </TabsTrigger>
            <TabsTrigger value="problems" data-testid="tab-problems">
              <CircleAlert /> Problems
              {problemCount > 0 && (
                <Badge variant="destructive" className="ml-0.5 h-4 px-1 font-mono text-[10px]">
                  {problemCount}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex-1" />
        <Button variant="outline" size="sm" className="hidden w-56 justify-start text-muted-foreground md:flex" onClick={() => setPaletteOpen(true)}>
          <Search data-icon="inline-start" />
          Search
          <Kbd className="ml-auto">{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</Kbd>
        </Button>
        <FilterPopover filter={filter} onChange={setFilter} choices={choices} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="Project actions" data-testid="project-actions">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={exportSnapshot} data-testid="export-snapshot">
              <Download /> Save analysis as JSON
            </DropdownMenuItem>
            {onRescan && (
              <DropdownMenuItem onSelect={() => onRescan(filter)}>
                <RefreshCw /> Re-scan folder
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onClose}>
              <FolderOpen /> Open another project
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel defaultSize="20" minSize="180px" maxSize="40">
          {view === 'code' ? (
            <CodeTree
              model={model}
              level={codeLevel}
              selectedId={selection?.type === 'code' ? selection.id : undefined}
              onModule={(id) => {
                setCodeFocus(null);
                setCodeScope({ module: id });
              }}
              onPackage={(module, pkg) => {
                setCodeFocus(null);
                if (codeLevel === 'package') {
                  setCodeScope(undefined);
                  setSelection({ type: 'code', id: packageNodeId(module, pkg) });
                } else setCodeScope({ module, package: pkg });
              }}
              onNode={openCodeNode}
            />
          ) : view === 'di' ? (
            <DiTree
              model={model}
              filter={filter}
              selectedId={selection?.type === 'di' ? selection.id : undefined}
              onContainer={(id) => {
                setDiFocus(null);
                setSelection({ type: 'di', id: `c:${id}` });
                if (diLevel === 'bindings') setDiScope({ container: id });
              }}
              onBinding={(i) => openDiNode(`b:${i}`)}
            />
          ) : (
            <ModuleTree model={model} selectedId={selection?.type === 'module' ? selection.id : undefined} onSelect={selectModule} />
          )}
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="54" minSize="30">
          <main className="relative size-full min-w-0">
            {view === 'modules' && (
              <>
                {graph.modules.length ? (
                  <ModuleGraphCanvas
                    view={graph}
                    selection={selection?.type === 'module' || selection?.type === 'link' ? selection : null}
                    onSelect={setSelection}
                    onFocus={(id) => setFocus({ id, depth: 1, direction: 'both' })}
                  />
                ) : (
                  <div className="flex size-full items-center justify-center p-8 text-center text-sm text-muted-foreground">No modules to show with the current filters.</div>
                )}
                {focus && <FocusBar focus={focus} onChange={setFocus} label={model.modules.find((m) => m.id === focus.id)?.path ?? focus.id} />}
                <GraphLegend modules={graph.modules} />
              </>
            )}
            {view === 'code' && (
              <CodeView
                model={model}
                view={code}
                level={codeLevel}
                counts={counts}
                onLevel={changeLevel}
                scope={codeFocus ? undefined : codeScope}
                onScope={setCodeScope}
                selection={selection}
                onSelect={setSelection}
                onFocus={(id) => setCodeFocus({ id, depth: 1, direction: 'both' })}
              >
                {codeFocus && <FocusBar focus={codeFocus} onChange={setCodeFocus} label={codeLabel(codeFocus.id)} />}
              </CodeView>
            )}
            {view === 'di' && (
              <DiView
                model={model}
                view={di}
                level={diLevel}
                counts={diCounts}
                onLevel={changeDiLevel}
                scope={diFocus || diLevel === 'containers' ? undefined : diScope}
                onScope={setDiScope}
                selection={selection}
                onSelect={setSelection}
                onFocus={diNav.onFocus}
              >
                {diFocus && <FocusBar focus={diFocus} onChange={setDiFocus} label={diLabel(diFocus.id)} />}
              </DiView>
            )}
            {view === 'libraries' && (
              <LibrariesView model={model} selectedId={selection?.type === 'library' ? selection.id : undefined} showBuildLogic={filter.showBuildLogic} onSelect={(id) => setSelection({ type: 'library', id })} />
            )}
            {view === 'problems' && <ProblemsView model={model} onSelectModule={selectModule} />}
          </main>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="26" minSize="240px" maxSize="50">
          <Inspector
            model={model}
            selection={selection}
            links={links}
            codeLinks={codeLinks}
            codeLabel={codeLabel}
            codeNav={{
              onNode: openCodeNode,
              onModule: selectModule,
              onFocus: (id) => {
                setView('code');
                if (id.startsWith('c:')) setCodeLevel('class');
                else if (id.startsWith('f:')) setCodeLevel('file');
                else if (id.startsWith('p:')) setCodeLevel('package');
                setCodeFocus({ id, depth: 1, direction: 'both' });
                setSelection({ type: 'code', id });
              },
              di: { onNode: openDiNode, visible: diVisible },
            }}
            diLinks={diLinks}
            diLabel={diLabel}
            diNav={diNav}
            onSelect={(s) => (s?.type === 'module' ? selectModule(s.id) : setSelection(s))}
            onFocus={(id) => {
              setFocus({ id, depth: 1, direction: 'both' });
              setView('modules');
            }}
            onShowCode={showModuleCode}
            onClose={() => setSelection(null)}
          />
        </ResizablePanel>
      </ResizablePanelGroup>

      <footer className="flex h-7 shrink-0 items-center gap-4 border-t px-3 font-mono text-[11px] text-muted-foreground tabular-nums" data-testid="status-bar">
        <span>{projectModules} modules</span>
        {logicModules > 0 && <span>{logicModules} build-logic modules</span>}
        <span>{moduleEdges} module dependencies</span>
        <span>{model.libraries.length} libraries</span>
        <span>{model.conventions.length} convention plugins</span>
        {model.code && (
          <span>
            {model.code.files.length.toLocaleString()} source files · {model.code.classes.filter((c) => c.file >= 0).length.toLocaleString()} classes
          </span>
        )}
        {model.di && (model.di.bindings.length > 0 || model.di.containers.length > 0) && (
          <span data-testid="status-di">
            {model.di.stats.providers.toLocaleString()} DI bindings
            {model.di.stats.unresolved > 0 && ` · ${model.di.stats.unresolved.toLocaleString()} without a provider`}
          </span>
        )}
        <span className="ml-auto">{origin}</span>
      </footer>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        model={model}
        onModule={selectModule}
        onLibrary={(id) => {
          setSelection({ type: 'library', id });
          setView('libraries');
        }}
        onClass={openCodeNode}
        onDi={openDiNode}
        onView={setView}
        onExport={exportSnapshot}
      />
    </div>
  );
}

function FocusBar({ focus, onChange, label }: { focus: Focus; onChange: (f: Focus | null) => void; label: string }) {
  return (
    <div className="absolute top-3 left-3 flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-xs shadow-sm" data-testid="focus-bar">
      <Crosshair className="size-3.5 text-muted-foreground" />
      <span className="max-w-48 truncate font-mono font-medium">{label}</span>
      <Select value={focus.direction} onValueChange={(v) => onChange({ ...focus, direction: v as Focus['direction'] })}>
        <SelectTrigger size="sm" className="h-7 w-36" aria-label="Direction">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="both">Both directions</SelectItem>
          <SelectItem value="dependencies">Depends on</SelectItem>
          <SelectItem value="dependents">Used by</SelectItem>
        </SelectContent>
      </Select>
      <Select value={String(focus.depth)} onValueChange={(v) => onChange({ ...focus, depth: Number(v) })}>
        <SelectTrigger size="sm" className="h-7 w-24" aria-label="Depth">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="1">1 step</SelectItem>
          <SelectItem value="2">2 steps</SelectItem>
          <SelectItem value="3">3 steps</SelectItem>
          <SelectItem value="99">All</SelectItem>
        </SelectContent>
      </Select>
      <Button variant="ghost" size="icon-xs" aria-label="Clear focus" onClick={() => onChange(null)}>
        <X />
      </Button>
    </div>
  );
}
