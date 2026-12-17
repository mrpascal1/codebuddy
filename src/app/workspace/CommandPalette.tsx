import { useMemo, useState } from 'react';
import { Boxes, CircleAlert, Download, Library, Network, Shapes } from 'lucide-react';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import type { ProjectModel } from '@/core/model';
import { KindDot } from './parts';

export type WorkspaceView = 'modules' | 'code' | 'libraries' | 'problems';

/** Classes are only listed once something is typed, and at most this many. */
const MAX_CLASSES = 40;

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  model: ProjectModel;
  onModule: (id: string) => void;
  onLibrary: (id: string) => void;
  /** A class node id (`c:i`). */
  onClass: (id: string) => void;
  onView: (v: WorkspaceView) => void;
  onExport: () => void;
}

export function CommandPalette({ open, onOpenChange, model, onModule, onLibrary, onClass, onView, onExport }: Props) {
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
            <CommandItem onSelect={run(() => onView('libraries'))}>
              <Library /> Libraries <CommandShortcut>3</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('problems'))}>
              <CircleAlert /> Problems <CommandShortcut>4</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(onExport)}>
              <Download /> Save analysis as JSON
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Modules">
            {model.modules.map((m) => (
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
          <CommandGroup heading="Libraries">
            {model.libraries.map((l) => (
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
