import { useMemo, useState } from 'react';
import { Boxes, ChevronRight, Search, Syringe } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import type { DiContainer } from '@/core/di/model';
import { bindingCategory, bindingLabel, bindingNodeId, containerNodeId, diIndex, diVisibility } from '@/core/graph/diGraph';
import type { GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { useTheme } from '@/app/theme/ThemeProvider';
import { diColor } from './diStyle';
import { VirtualRows } from '@/app/shell/VirtualRows';

interface Props {
  model: ProjectModel;
  /** Only what the filter shows is listed (source sets, flavor, build type). */
  filter: GraphFilter;
  /** Node id of the selection (`c:…`, `b:…`). */
  selectedId?: string;
  onContainer: (id: string) => void;
  onBinding: (index: number) => void;
}

const MAX_RESULTS = 50;
const KIND_RANK: Record<DiContainer['kind'], number> = { 'koin-app': 0, 'hilt-component': 1, component: 2, subcomponent: 3, 'dagger-module': 4, 'koin-module': 5, 'koin-scope': 6, unscoped: 7 };

type Aria = { 'aria-level': number; 'aria-posinset': number; 'aria-setsize': number };
type TreeRow = { depth: number; level: number; pos: number; size: number } & ({ t: 'c'; id: string } | { t: 'b'; i: number } | { t: 'l' });

/** Containers (nested like the graph boxes) with the bindings inside them, and search. */
export function DiTree({ model, filter, selectedId, onContainer, onBinding }: Props) {
  const idx = diIndex(model);
  const { theme } = useTheme();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['hc:SingletonComponent']));
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const vis = useMemo(() => diVisibility(model, filter), [model, filter]);
  const roots = useMemo(() => {
    if (!idx) return [];
    const sort = (ids: string[]) =>
      ids
        .filter((id) => vis.containers.has(id))
        .map((id) => idx.container.get(id)!)
        .sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.name.localeCompare(b.name))
        .map((c) => c.id);
    return { containers: sort(idx.di.containers.filter((c) => !c.parent).map((c) => c.id)), sort };
  }, [idx, vis]);
  const loose = useMemo(() => (idx ? idx.di.bindings.flatMap((b, i) => (b.container || !vis.bindings.has(i) ? [] : [i])) : []), [idx, vis]);

  // The open part of the tree as flat rows (a flat ARIA tree with levels), so only the rows in view are drawn.
  const rows = useMemo(() => {
    const out: TreeRow[] = [];
    if (!idx || Array.isArray(roots)) return out;
    const walk = (ids: string[], depth: number, level: number, extra: number[]) => {
      const size = ids.length + extra.length;
      ids.forEach((id, k) => {
        out.push({ t: 'c', id, depth, level, pos: k + 1, size });
        if (!open.has(id)) return;
        const inside = (idx.bindingsIn.get(id) ?? []).filter((i) => vis.bindings.has(i));
        walk(roots.sort(idx.children.get(id) ?? []), depth + 1, level + 1, inside);
      });
      extra.forEach((i, k) => out.push({ t: 'b', i, depth: depth + 1, level, pos: ids.length + k + 1, size }));
    };
    const top = roots.containers.length + (loose.length ? 1 : 0);
    walk(roots.containers, 0, 1, []);
    out.forEach((r) => r.level === 1 && (r.size = top));
    if (loose.length) {
      out.push({ t: 'l', depth: 0, level: 1, pos: top, size: top });
      if (open.has('~loose')) loose.forEach((i, k) => out.push({ t: 'b', i, depth: 2, level: 2, pos: k + 1, size: loose.length }));
    }
    return out;
  }, [idx, roots, vis, open, loose]);

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!idx || !q) return null;
    const bindings: number[] = [];
    idx.di.bindings.forEach((b, i) => {
      if (bindings.length < MAX_RESULTS && vis.bindings.has(i) && (b.label.toLowerCase().includes(q) || b.key.toLowerCase().includes(q))) bindings.push(i);
    });
    const containers = idx.di.containers.filter((c) => vis.containers.has(c.id) && c.name.toLowerCase().includes(q)).slice(0, MAX_RESULTS);
    return { bindings, containers };
  }, [idx, q, vis]);

  if (!idx || !roots || Array.isArray(roots)) return <nav className="h-full bg-sidebar" aria-label="Dependency injection" />;

  const bindingRow = (i: number, depth: number, hint?: string, role: 'treeitem' | 'option' = 'treeitem', aria?: Aria) => {
    const b = idx.di.bindings[i]!;
    const id = bindingNodeId(i);
    const cat = bindingCategory(b.kind);
    return (
      <li key={id} role={role} aria-selected={selectedId === id} data-node={id} {...aria}>
        <button
          type="button"
          onClick={() => onBinding(i)}
          title={b.key || b.label}
          className={cn('flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left hover:bg-muted', selectedId === id && 'bg-accent')}
          style={{ paddingLeft: 8 + depth * 12 }}
        >
          <span className={cn('size-2 shrink-0 rounded-[3px] border-[1.5px]', cat === 'site' && 'border-dashed')} style={{ borderColor: diColor(cat, theme) }} aria-hidden="true" />
          <span className={cn('truncate font-mono text-[12px]', cat === 'site' && 'italic')}>{bindingLabel(b)}</span>
          {hint && <span className="ml-auto max-w-[45%] shrink-0 truncate pl-2 font-mono text-[10px] text-muted-foreground">{hint}</span>}
        </button>
      </li>
    );
  };

  const containerRow = (id: string, depth: number, aria: Aria) => {
    const c = idx.container.get(id)!;
    const kids = roots.sort(idx.children.get(id) ?? []);
    const inside = (idx.bindingsIn.get(id) ?? []).filter((i) => vis.bindings.has(i));
    const isOpen = open.has(id);
    const nid = containerNodeId(id);
    const hasKids = kids.length + inside.length > 0;
    return (
      <li key={id} role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={selectedId === nid} {...aria}>
        <div className={cn('flex h-7 items-center gap-1 rounded-md pr-2 hover:bg-muted', selectedId === nid && 'bg-accent')} style={{ paddingLeft: 4 + depth * 12 }}>
          {hasKids ? (
            <button type="button" aria-label={isOpen ? `Collapse ${c.name}` : `Expand ${c.name}`} onClick={() => toggle(id)} className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background">
              <ChevronRight className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
            </button>
          ) : (
            <span className="size-5 shrink-0" />
          )}
          <button type="button" onClick={() => onContainer(id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={c.fqn ?? c.name} data-container={id}>
            <Boxes className="size-3.5 shrink-0" style={{ color: c.kind === 'unscoped' ? undefined : diColor(c.kind, theme) }} />
            <span className={cn('truncate font-mono text-[12px]', c.test && 'text-muted-foreground')}>{c.name}</span>
            <span aria-hidden="true" className="ml-auto font-mono text-[10px] text-muted-foreground tabular-nums">
              {inside.length || ''}
            </span>
          </button>
        </div>
      </li>
    );
  };

  const looseRow = (aria: Aria) => (
    <li key="~loose" role="treeitem" aria-expanded={open.has('~loose')} {...aria}>
      <div className="flex h-7 items-center gap-1 rounded-md pr-2 hover:bg-muted" style={{ paddingLeft: 4 }}>
        <button type="button" aria-label={open.has('~loose') ? 'Collapse injection sites outside containers' : 'Expand injection sites outside containers'} onClick={() => toggle('~loose')} className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background">
          <ChevronRight className={cn('size-3.5 transition-transform', open.has('~loose') && 'rotate-90')} />
        </button>
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <Syringe className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-[12px]">Outside any container</span>
          <span aria-hidden="true" className="ml-auto font-mono text-[10px] text-muted-foreground tabular-nums">
            {loose.length}
          </span>
        </span>
      </div>
    </li>
  );

  const treeRow = (k: number) => {
    const r = rows[k]!;
    const aria: Aria = { 'aria-level': r.level, 'aria-posinset': r.pos, 'aria-setsize': r.size };
    if (r.t === 'c') return containerRow(r.id, r.depth, aria);
    if (r.t === 'b') return bindingRow(r.i, r.depth, undefined, 'treeitem', aria);
    return looseRow(aria);
  };

  return (
    <nav className="flex h-full min-w-0 flex-col bg-sidebar" aria-label="Dependency injection">
      <div className="shrink-0 border-b p-2">
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={`Filter ${vis.bindings.size.toLocaleString()} bindings`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter bindings and containers"
            data-testid="di-filter"
          />
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {results ? (
            results.bindings.length + results.containers.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing matches “{query}”.</p>
            ) : (
              <div className="space-y-3">
                {results.bindings.length > 0 && (
                  <div>
                    <p className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      Bindings <span className="font-mono">{results.bindings.length === MAX_RESULTS ? `${MAX_RESULTS}+` : results.bindings.length}</span>
                    </p>
                    <ul role="listbox" aria-label="Matching bindings">
                      {results.bindings.map((i) => {
                        const b = idx.di.bindings[i]!;
                        return bindingRow(i, 0, b.container ? idx.container.get(b.container)?.name : undefined, 'option');
                      })}
                    </ul>
                  </div>
                )}
                {results.containers.length > 0 && (
                  <div>
                    <p className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                      Containers <span className="font-mono">{results.containers.length}</span>
                    </p>
                    <ul role="listbox" aria-label="Matching containers">
                      {results.containers.map((c) => (
                        <li key={c.id} role="option" aria-selected={selectedId === containerNodeId(c.id)}>
                          <button type="button" onClick={() => onContainer(c.id)} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted">
                            <Boxes className="size-3.5 shrink-0 text-muted-foreground" />
                            <span className="truncate font-mono text-[12px]">{c.name}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          ) : (
            <VirtualRows role="tree" aria-label="Dependency-injection containers" count={rows.length} rowHeight={28} row={treeRow} />
          )}
        </div>
      </ScrollArea>
    </nav>
  );
}
