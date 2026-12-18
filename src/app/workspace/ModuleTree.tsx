import { useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import type { Module, ProjectModel } from '@/core/model';
import { KindDot } from './parts';
import { VirtualRows } from '@/app/shell/VirtualRows';

interface TreeNode {
  key: string;
  name: string;
  module?: Module;
  children: TreeNode[];
}

/** Builds a folder-like tree from Gradle paths; each included build gets its own top-level branch. */
function buildTree(model: ProjectModel): TreeNode[] {
  const roots: TreeNode[] = [];
  const byBuild = new Map<string, TreeNode>();
  for (const m of model.modules) {
    let rootList = roots;
    if (m.build) {
      let b = byBuild.get(m.build);
      if (!b) {
        b = { key: `build:${m.build}`, name: m.build, children: [] };
        byBuild.set(m.build, b);
      }
      rootList = b.children;
    }
    if (m.path === ':') {
      if (!m.build) roots.unshift({ key: m.id, name: ': (root)', module: m, children: [] });
      else rootList.unshift({ key: m.id, name: '(root)', module: m, children: [] });
      continue;
    }
    const segs = m.path.split(':').filter(Boolean);
    let list = rootList;
    let prefix = m.build ? `${m.build}|` : '';
    for (let i = 0; i < segs.length; i++) {
      prefix += `:${segs[i]}`;
      let node = list.find((n) => n.name === segs[i]);
      if (!node) {
        node = { key: `dir:${prefix}`, name: segs[i]!, children: [] };
        list.push(node);
      }
      if (i === segs.length - 1) {
        node.module = m;
        node.key = m.id;
      }
      list = node.children;
    }
  }
  roots.push(...byBuild.values());
  return roots;
}

interface Props {
  model: ProjectModel;
  selectedId?: string;
  onSelect: (id: string) => void;
}

export function ModuleTree({ model, selectedId, onSelect }: Props) {
  const tree = useMemo(() => buildTree(model), [model]);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(model.builds.filter((b) => b.role === 'plugin' || b.role === 'buildSrc').map((b) => `build:${b.name}`)));
  const depCount = useMemo(() => {
    const c = new Map<string, number>();
    for (const e of model.edges) if (e.target === 'module') c.set(e.from, (c.get(e.from) ?? 0) + 1);
    return c;
  }, [model]);

  const q = query.trim().toLowerCase();
  const matches = q ? model.modules.filter((m) => `${m.build} ${m.path} ${m.namespace ?? ''}`.toLowerCase().includes(q)) : [];

  const toggle = (key: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  // The open part of the tree as a flat list of rows (drawn as a flat ARIA tree with levels, so only the rows in
  // view need to be in the page).
  const rows = useMemo(() => {
    const out: { node: TreeNode; depth: number; pos: number; size: number }[] = [];
    const walk = (nodes: TreeNode[], depth: number) =>
      nodes.forEach((node, i) => {
        out.push({ node, depth, pos: i + 1, size: nodes.length });
        if (node.children.length && !collapsed.has(node.key)) walk(node.children, depth + 1);
      });
    walk(tree, 0);
    return out;
  }, [tree, collapsed]);

  const row = (i: number) => {
    const { node, depth, pos, size } = rows[i]!;
    const hasKids = node.children.length > 0;
    const open = !collapsed.has(node.key);
    const m = node.module;
    return (
      <li key={node.key} role="treeitem" aria-level={depth + 1} aria-posinset={pos} aria-setsize={size} aria-expanded={hasKids ? open : undefined} aria-selected={m ? m.id === selectedId : undefined}>
        <div
          className={cn('group flex h-7 items-center gap-1 rounded-md pr-2 text-sm hover:bg-muted', m && m.id === selectedId && 'bg-accent text-accent-foreground')}
          style={{ paddingLeft: 4 + depth * 12 }}
        >
          {hasKids ? (
            <button type="button" aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`} onClick={() => toggle(node.key)} className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background">
              <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
            </button>
          ) : (
            <span className="size-5 shrink-0" />
          )}
          {m ? (
            <button type="button" onClick={() => onSelect(m.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={m.path}>
              <KindDot kind={m.kind} />
              <span className="truncate font-mono text-[12.5px]">{node.name}</span>
              {(depCount.get(m.id) ?? 0) > 0 && (
                <span aria-hidden="true" title={`Depends on ${depCount.get(m.id)} modules`} className="ml-auto font-mono text-[10px] text-muted-foreground tabular-nums">
                  {depCount.get(m.id)}
                </span>
              )}
            </button>
          ) : (
            <button type="button" onClick={() => toggle(node.key)} className="min-w-0 flex-1 truncate text-left text-[12.5px] text-muted-foreground">
              {node.key.startsWith('build:') ? `${node.name} (build)` : node.name}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <nav className="flex h-full min-w-0 flex-col bg-sidebar" aria-label="Modules">
      <div className="shrink-0 border-b p-2">
        <InputGroup>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder={`Filter ${model.modules.length} modules`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter modules" data-testid="module-filter" />
        </InputGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {q ? (
            matches.length ? (
              <VirtualRows
                role="listbox"
                aria-label="Matching modules"
                count={matches.length}
                rowHeight={28}
                row={(i) => {
                  const m = matches[i]!;
                  return (
                  <li key={m.id} role="option" aria-selected={m.id === selectedId}>
                    <button
                      type="button"
                      onClick={() => onSelect(m.id)}
                      className={cn('flex h-7 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted', m.id === selectedId && 'bg-accent')}
                    >
                      <KindDot kind={m.kind} />
                      <span className="truncate font-mono text-[12.5px]">{m.build ? `${m.build} ${m.path}` : m.path}</span>
                    </button>
                  </li>
                  );
                }}
              />
            ) : (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">No module matches “{query}”.</p>
            )
          ) : (
            <VirtualRows role="tree" aria-label="Module tree" count={rows.length} rowHeight={28} row={row} />
          )}
        </div>
      </ScrollArea>
    </nav>
  );
}
