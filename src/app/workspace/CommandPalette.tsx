import { useMemo, useState } from 'react';
import { Boxes, CircleAlert, CircleUserRound, Download, Gauge, Library, Lightbulb, Network, Shapes, Share, SlidersHorizontal, Syringe } from 'lucide-react';
import { bindingLabel, bindingNodeId, containerNodeId } from '@/core/graph/diGraph';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import type { ProjectModel } from '@/core/model';
import { KindDot } from './parts';

export type WorkspaceView = 'modules' | 'code' | 'di' | 'libraries' | 'insights' | 'quality' | 'problems';

/** Classes are only listed once something is typed, and at most this many. */
const MAX_CLASSES = 40;
/** Past this many modules (or libraries) the list is narrowed by the typed text first, and capped at LIST_CAP. */
const BIG_LIST = 200;
const LIST_CAP = 50;

/**
 * Items whose search text holds every typed word. Small lists are left whole for the palette's own fuzzy matching;
 * on 1,000 modules that matching re-scores and redraws every item on each keystroke (over 100 ms).
 */
function narrow<T>(items: T[], text: (t: T) => string, q: string): T[] {
  if (items.length <= BIG_LIST) return items;
  const words = q.split(/\s+/).filter(Boolean);
  const out: T[] = [];
  for (const it of items) {
    if (out.length >= LIST_CAP) break;
    const t = text(it).toLowerCase();
    if (words.every((w) => t.includes(w))) out.push(it);
  }
  return out;
}

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  model: ProjectModel;
  onModule: (id: string) => void;
  onLibrary: (id: string) => void;
  /** A class node id (`c:i`). */
  onClass: (id: string) => void;
  /** A DI node id (`b:i` binding, `c:id` container). */
  onDi: (id: string) => void;
  onView: (v: WorkspaceView) => void;
  onExport: () => void;
  /** Opens the Export dialog. */
  onExportDialog: () => void;
  onAbout: () => void;
  onThresholds: () => void;
}

export function CommandPalette({ open, onOpenChange, model, onModule, onLibrary, onClass, onDi, onView, onExport, onExportDialog, onAbout, onThresholds }: Props) {
  const [query, setQuery] = useState('');
  const run = (f: () => void) => () => {
    onOpenChange(false);
    setQuery('');
    f();
  };
  const q = query.trim().toLowerCase();
  const classes = useMemo(() => {
    const out: number[] = [];
    if (q.length < 2 || !model.code) return out;
    model.code.classes.forEach((c, i) => {
      if (out.length < MAX_CLASSES && c.file >= 0 && c.name.toLowerCase().includes(q)) out.push(i);
    });
    return out;
  }, [model, q]);
  const di = useMemo(() => {
    const bindings: number[] = [];
    if (q.length < 2 || !model.di) return { bindings, containers: [] };
    model.di.bindings.forEach((b, i) => {
      if (bindings.length < MAX_CLASSES && b.label.toLowerCase().includes(q)) bindings.push(i);
    });
    return { bindings, containers: model.di.containers.filter((c) => c.name.toLowerCase().includes(q)).slice(0, MAX_CLASSES) };
  }, [model, q]);
  const modules = useMemo(() => narrow(model.modules, (m) => `${m.build ?? ''} ${m.path} ${m.id} ${m.namespace ?? ''}`, q), [model, q]);
  const libraries = useMemo(() => narrow(model.libraries, (l) => `${l.id} ${l.aliases.join(' ')}`, q), [model, q]);
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Jump to a module, library or view">
      <Command>
        <CommandInput placeholder="Search modules, classes, libraries, actions…" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>Nothing found.</CommandEmpty>
          <CommandGroup heading="Views">
            <CommandItem onSelect={run(() => onView('modules'))}>
              <Network /> Module graph <CommandShortcut>1</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('code'))}>
              <Shapes /> Code graph <CommandShortcut>2</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('di'))}>
              <Syringe /> Dependency injection <CommandShortcut>3</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('libraries'))}>
              <Library /> Libraries <CommandShortcut>4</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('insights'))}>
              <Lightbulb /> Insights: cycles, metrics, rules <CommandShortcut>5</CommandShortcut>
            </CommandItem>
            <CommandItem value="quality class metrics coupling cohesion complexity size treemap sunburst" onSelect={run(() => onView('quality'))}>
              <Gauge /> Quality: class metrics and maps <CommandShortcut>6</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('problems'))}>
              <CircleAlert /> Problems <CommandShortcut>7</CommandShortcut>
            </CommandItem>
            <CommandItem value="edit quality thresholds levels" onSelect={run(onThresholds)}>
              <SlidersHorizontal /> Edit quality thresholds
            </CommandItem>
            <CommandItem value="export images svg png mermaid dot csv tables zip html report" onSelect={run(onExportDialog)} data-testid="palette-export">
              <Share /> Export… (images, Mermaid, DOT, CSV, report)
            </CommandItem>
            <CommandItem onSelect={run(onExport)}>
              <Download /> Save analysis as JSON
            </CommandItem>
            <CommandItem value="about the developer credits author" onSelect={run(onAbout)}>
              <CircleUserRound /> About the developer
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Modules">
            {modules.map((m) => (
              <CommandItem key={m.id} value={`module ${m.id} ${m.namespace ?? ''}`} onSelect={run(() => onModule(m.id))}>
                <KindDot kind={m.kind} />
                <span className="font-mono">{m.build ? `${m.build} ${m.path}` : m.path}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          {classes.length > 0 && (
            <CommandGroup heading="Classes">
              {classes.map((i) => {
                const c = model.code!.classes[i]!;
                return (
                  <CommandItem key={i} value={`class ${c.name} ${c.fqn}`} onSelect={run(() => onClass(`c:${i}`))}>
                    <Shapes />
                    <span className="font-mono">{c.name}</span>
                    <span className="ml-auto truncate font-mono text-xs text-muted-foreground">{c.package}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
          {di.bindings.length + di.containers.length > 0 && (
            <CommandGroup heading="Dependency injection">
              {di.containers.map((c) => (
                <CommandItem key={c.id} value={`di container ${c.name} ${c.id}`} onSelect={run(() => onDi(containerNodeId(c.id)))}>
                  <Boxes />
                  <span className="font-mono">{c.name}</span>
                </CommandItem>
              ))}
              {di.bindings.map((i) => {
                const b = model.di!.bindings[i]!;
                return (
                  <CommandItem key={i} value={`di binding ${b.label} ${b.key} ${i}`} onSelect={run(() => onDi(bindingNodeId(i)))}>
                    <Syringe />
                    <span className="font-mono">{bindingLabel(b)}</span>
                    {b.container && <span className="ml-auto truncate font-mono text-xs text-muted-foreground">{model.di!.containers.find((c) => c.id === b.container)?.name}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}
          <CommandGroup heading="Libraries">
            {libraries.map((l) => (
              <CommandItem key={l.id} value={`library ${l.id} ${l.aliases.join(' ')}`} onSelect={run(() => onLibrary(l.id))}>
                <Boxes />
                <span className="font-mono">{l.id}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
