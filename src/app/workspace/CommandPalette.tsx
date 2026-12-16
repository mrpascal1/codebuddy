import { Boxes, CircleAlert, Download, Library, Network } from 'lucide-react';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command';
import type { ProjectModel } from '@/core/model';
import { KindDot } from './parts';

export type WorkspaceView = 'modules' | 'libraries' | 'problems';

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  model: ProjectModel;
  onModule: (id: string) => void;
  onLibrary: (id: string) => void;
  onView: (v: WorkspaceView) => void;
  onExport: () => void;
}

export function CommandPalette({ open, onOpenChange, model, onModule, onLibrary, onView, onExport }: Props) {
  const run = (f: () => void) => () => {
    onOpenChange(false);
    f();
  };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Jump to a module, library or view">
      <Command>
        <CommandInput placeholder="Search modules, libraries, actions…" />
        <CommandList>
          <CommandEmpty>Nothing found.</CommandEmpty>
          <CommandGroup heading="Views">
            <CommandItem onSelect={run(() => onView('modules'))}>
              <Network /> Module graph <CommandShortcut>1</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('libraries'))}>
              <Library /> Libraries <CommandShortcut>2</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={run(() => onView('problems'))}>
              <CircleAlert /> Problems <CommandShortcut>3</CommandShortcut>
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
