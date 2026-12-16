import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, Crosshair, Download, Ellipsis, FolderOpen, Library, Network, RefreshCw, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { buildLogicIds, moduleGraph, variantChoices, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { createSnapshot, snapshotFileName } from '@/core/snapshot';
import { ModuleGraphCanvas } from '@/app/graph/ModuleGraphCanvas';
import { CommandPalette, type WorkspaceView } from './CommandPalette';
import { FilterPopover } from './FilterPopover';
import { GraphLegend } from './GraphLegend';
import { Inspector, type Selection } from './Inspector';
import { LibrariesView } from './LibrariesView';
import { ModuleTree } from './ModuleTree';
import { ProblemsView } from './ProblemsView';

type Focus = { id: string; depth: number; direction: 'both' | 'dependencies' | 'dependents' };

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

  const choices = useMemo(() => variantChoices(model), [model]);
  const graph = useMemo(() => moduleGraph(model, filter, focus ?? undefined), [model, filter, focus]);
  const links = useMemo(() => new Map(graph.links.map((l) => [l.id, l])), [graph]);
  const problemCount = model.diagnostics.filter((d) => d.severity !== 'info').length;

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
      else if (e.key === '2') setView('libraries');
      else if (e.key === '3') setView('problems');
      else if (e.key === 'Escape') {
        if (focus) setFocus(null);
        else setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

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
          <ModuleTree model={model} selectedId={selection?.type === 'module' ? selection.id : undefined} onSelect={selectModule} />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="54" minSize="30">
          <main className="relative size-full min-w-0">
            {view === 'modules' && (
              <>
                {graph.modules.length ? (
                  <ModuleGraphCanvas view={graph} selection={selection?.type === 'library' ? null : selection} onSelect={setSelection} onFocus={(id) => setFocus({ id, depth: 1, direction: 'both' })} />
                ) : (
                  <div className="flex size-full items-center justify-center p-8 text-center text-sm text-muted-foreground">No modules to show with the current filters.</div>
                )}
                {focus && <FocusBar focus={focus} onChange={setFocus} label={model.modules.find((m) => m.id === focus.id)?.path ?? focus.id} />}
                <GraphLegend modules={graph.modules} />
              </>
            )}
            {view === 'libraries' && (
              <LibrariesView model={model} selectedId={selection?.type === 'library' ? selection.id : undefined} showBuildLogic={filter.showBuildLogic} onSelect={(id) => setSelection({ type: 'library', id })} />
            )}
            {view === 'problems' && <ProblemsView model={model} onSelectModule={selectModule} />}
          </main>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="26" minSize="240px" maxSize="50">
          <Inspector model={model} selection={selection} links={links} onSelect={(s) => (s?.type === 'module' ? selectModule(s.id) : setSelection(s))} onFocus={(id) => {
            setFocus({ id, depth: 1, direction: 'both' });
            setView('modules');
          }} onClose={() => setSelection(null)} />
        </ResizablePanel>
      </ResizablePanelGroup>

      <footer className="flex h-7 shrink-0 items-center gap-4 border-t px-3 font-mono text-[11px] text-muted-foreground tabular-nums" data-testid="status-bar">
        <span>{projectModules} modules</span>
        {logicModules > 0 && <span>{logicModules} build-logic modules</span>}
        <span>{moduleEdges} module dependencies</span>
        <span>{model.libraries.length} libraries</span>
        <span>{model.conventions.length} convention plugins</span>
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
