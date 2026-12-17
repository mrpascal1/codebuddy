import { useMemo, useState } from 'react';
import { ChevronRight, FileCode2, Package, Search, Shapes } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { codeIndex, packageNodeId, shortPackage, type CodeLevel } from '@/core/graph/codeGraph';
import type { Module, ProjectModel } from '@/core/model';
import { KindDot } from '@/app/workspace/parts';

interface PackageEntry {
  name: string;
  files: number[];
  classes: number[];
}

interface ModuleEntry {
  module: Module;
  packages: PackageEntry[];
  classes: number;
}

interface Props {
  model: ProjectModel;
  level: CodeLevel;
  /** Node id of the selection (`p:…`, `f:…`, `c:…`). */
  selectedId?: string;
  onModule: (id: string) => void;
  onPackage: (module: string, pkg: string) => void;
  /** A file (`f:i`) or class (`c:i`) node. */
  onNode: (id: string) => void;
}

/** Most search results listed per kind. */
const MAX_RESULTS = 50;

/** Module → package → file or class tree for the Code tab, with search. */
export function CodeTree({ model, level, selectedId, onModule, onPackage, onNode }: Props) {
  const idx = codeIndex(model);
  const entries = useMemo<ModuleEntry[]>(() => {
    if (!idx) return [];
    const byModule = new Map<string, Map<string, PackageEntry>>();
    idx.code.classes.forEach((c, i) => {
      if (c.file < 0) return;
      let pk = byModule.get(c.module);
      if (!pk) byModule.set(c.module, (pk = new Map()));
      let p = pk.get(c.package);
      if (!p) pk.set(c.package, (p = { name: c.package, files: [], classes: [] }));
      p.classes.push(i);
      if (!p.files.includes(c.file)) p.files.push(c.file);
    });
    const mods = new Map(model.modules.map((m) => [m.id, m]));
    return [...byModule]
      .map(([id, pk]) => ({
        module: mods.get(id)!,
        packages: [...pk.values()].sort((a, b) => a.name.localeCompare(b.name)),
        classes: [...pk.values()].reduce((n, p) => n + p.classes.length, 0),
      }))
      .filter((e) => e.module)
      .sort((a, b) => (a.module.build + a.module.path).localeCompare(b.module.build + b.module.path));
  }, [model, idx]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!idx || !q) return null;
    const classes: number[] = [];
    idx.code.classes.forEach((c, i) => {
      if (c.file >= 0 && classes.length < MAX_RESULTS && c.name.toLowerCase().includes(q)) classes.push(i);
    });
    const files: number[] = [];
    idx.code.files.forEach((f, i) => {
      if (files.length < MAX_RESULTS && f.path.slice(f.path.lastIndexOf('/') + 1).toLowerCase().includes(q)) files.push(i);
    });
    const packages: { module: string; name: string }[] = [];
    for (const e of entries) for (const p of e.packages) if (packages.length < MAX_RESULTS && p.name.toLowerCase().includes(q)) packages.push({ module: e.module.id, name: p.name });
    return { classes, files, packages };
  }, [idx, q, entries]);

  if (!idx) return <nav className="h-full bg-sidebar" aria-label="Code" />;

  const leafRows = (p: PackageEntry, depth: number) =>
    level === 'file'
      ? p.files.map((fi) => {
          const f = idx.code.files[fi]!;
          return <LeafRow key={fi} id={`f:${fi}`} depth={depth} icon={<FileCode2 />} label={f.path.slice(f.path.lastIndexOf('/') + 1)} title={f.path} selected={selectedId === `f:${fi}`} onClick={() => onNode(`f:${fi}`)} />;
        })
      : p.classes.map((ci) => {
          const c = idx.code.classes[ci]!;
          return <LeafRow key={ci} id={`c:${ci}`} depth={depth} icon={<Shapes />} label={c.name} title={c.fqn} italic={c.kind === 'interface' || c.kind === 'annotation'} selected={selectedId === `c:${ci}`} onClick={() => onNode(`c:${ci}`)} />;
        });

  return (
    <nav className="flex h-full min-w-0 flex-col bg-sidebar" aria-label="Code">
      <div className="shrink-0 border-b p-2">
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={`Filter ${idx.code.classes.filter((c) => c.file >= 0).length.toLocaleString()} classes`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter classes, files and packages"
            data-testid="code-filter"
          />
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {results ? (
            results.classes.length + results.files.length + results.packages.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing matches “{query}”.</p>
            ) : (
              <div className="space-y-3">
                <ResultGroup title="Classes" count={results.classes.length}>
                  {results.classes.map((ci) => {
                    const c = idx.code.classes[ci]!;
                    return (
                      <LeafRow role="option" key={ci} id={`c:${ci}`} depth={0} icon={<Shapes />} label={c.name} hint={idx.modulePath.get(c.module)} title={c.fqn} selected={selectedId === `c:${ci}`} onClick={() => onNode(`c:${ci}`)} />
                    );
                  })}
                </ResultGroup>
                <ResultGroup title="Files" count={results.files.length}>
                  {results.files.map((fi) => {
                    const f = idx.code.files[fi]!;
                    return (
                      <LeafRow role="option" key={fi} id={`f:${fi}`} depth={0} icon={<FileCode2 />} label={f.path.slice(f.path.lastIndexOf('/') + 1)} hint={idx.modulePath.get(f.module)} title={f.path} selected={selectedId === `f:${fi}`} onClick={() => onNode(`f:${fi}`)} />
                    );
                  })}
                </ResultGroup>
                <ResultGroup title="Packages" count={results.packages.length}>
                  {results.packages.map((p) => (
                    <LeafRow
                      role="option"
                      key={p.module + p.name}
                      id={packageNodeId(p.module, p.name)}
                      depth={0}
                      icon={<Package />}
                      label={shortPackage(idx, p.name)}
                      hint={idx.modulePath.get(p.module)}
                      title={p.name}
                      selected={selectedId === packageNodeId(p.module, p.name)}
                      onClick={() => onPackage(p.module, p.name)}
                    />
                  ))}
                </ResultGroup>
              </div>
            )
          ) : (
            <ul role="tree" aria-label="Code tree">
              {entries.map((e) => {
                const mk = `m:${e.module.id}`;
                const mOpen = open.has(mk);
                return (
                  <li key={mk} role="treeitem" aria-expanded={mOpen}>
                    <div className="flex h-7 items-center gap-1 rounded-md pr-2 hover:bg-muted" style={{ paddingLeft: 4 }}>
                      <Chevron open={mOpen} label={e.module.path} onClick={() => toggle(mk)} />
                      <button type="button" onClick={() => onModule(e.module.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={`Show the code of ${e.module.path}`}>
                        <KindDot kind={e.module.kind} />
                        <span className="truncate font-mono text-[12.5px]">{e.module.build ? `${e.module.build} ${e.module.path}` : e.module.path}</span>
                        <span aria-hidden="true" className="ml-auto font-mono text-[10px] text-muted-foreground tabular-nums">
                          {e.classes}
                        </span>
                      </button>
                    </div>
                    {mOpen && (
                      <ul role="group">
                        {e.packages.map((p) => {
                          const pk = packageNodeId(e.module.id, p.name);
                          const pOpen = open.has(pk) && level !== 'package';
                          return (
                            <li key={pk} role="treeitem" aria-expanded={level === 'package' ? undefined : pOpen} aria-selected={selectedId === pk}>
                              <div className={cn('flex h-7 items-center gap-1 rounded-md pr-2 hover:bg-muted', selectedId === pk && 'bg-accent')} style={{ paddingLeft: 16 }}>
                                {level === 'package' ? <span className="size-5 shrink-0" /> : <Chevron open={pOpen} label={p.name} onClick={() => toggle(pk)} />}
                                <button type="button" onClick={() => onPackage(e.module.id, p.name)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={p.name}>
                                  <Package className="size-3.5 shrink-0 text-muted-foreground" />
                                  <span className="truncate font-mono text-[12px]">{shortPackage(idx, p.name)}</span>
                                  <span aria-hidden="true" className="ml-auto font-mono text-[10px] text-muted-foreground tabular-nums">
                                    {level === 'file' ? p.files.length : p.classes.length}
                                  </span>
                                </button>
                              </div>
                              {pOpen && <ul role="group">{leafRows(p, 2)}</ul>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </ScrollArea>
    </nav>
  );
}

function Chevron({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={open ? `Collapse ${label}` : `Expand ${label}`} onClick={onClick} className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background">
      <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
    </button>
  );
}

function LeafRow({
  id,
  depth,
  icon,
  label,
  hint,
  title,
  italic,
  selected,
  onClick,
  role = 'treeitem',
}: {
  role?: 'treeitem' | 'option';
  id: string;
  depth: number;
  icon: React.ReactNode;
  label: string;
  hint?: string;
  title: string;
  italic?: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <li role={role} aria-selected={selected} data-node={id}>
      <button
        type="button"
        onClick={onClick}
        title={title}
        className={cn('flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left hover:bg-muted [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground', selected && 'bg-accent')}
        style={{ paddingLeft: 8 + depth * 12 + (depth ? 12 : 0) }}
      >
        {icon}
        <span className={cn('truncate font-mono text-[12px]', italic && 'italic')}>{label}</span>
        {hint && <span className="ml-auto max-w-[45%] shrink-0 truncate pl-2 font-mono text-[10px] text-muted-foreground">{hint}</span>}
      </button>
    </li>
  );
}

function ResultGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (!count) return null;
  return (
    <div>
      <p className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {title} <span className="font-mono">{count === MAX_RESULTS ? `${count}+` : count}</span>
      </p>
      <ul role="listbox" aria-label={`Matching ${title.toLowerCase()}`}>
        {children}
      </ul>
    </div>
  );
}
