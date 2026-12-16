import { useMemo, useState } from 'react';
import { ArrowDownUp, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { buildLogicIds, libraryUsage } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';

type SortKey = 'id' | 'users' | 'versions';

interface Props {
  model: ProjectModel;
  selectedId?: string;
  showBuildLogic: boolean;
  onSelect: (id: string) => void;
}

export function LibrariesView({ model, selectedId, showBuildLogic, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'users', desc: true });

  const rows = useMemo(() => {
    const usage = libraryUsage(model);
    const hidden = showBuildLogic ? new Set<string>() : buildLogicIds(model);
    return model.libraries
      .map((l) => {
        const edges = (usage.get(l.id) ?? []).filter((e) => !hidden.has(e.from));
        const users = new Set(edges.map((e) => e.from));
        const configs = [...new Set(edges.map((e) => e.config.base))].sort();
        return { lib: l, users: users.size, configs, test: edges.length > 0 && edges.every((e) => e.config.scope !== 'main') };
      })
      .filter((r) => r.users > 0);
  }, [model, showBuildLogic]);

  const q = query.trim().toLowerCase();
  const visible = rows
    .filter((r) => (!q || `${r.lib.id} ${r.lib.aliases.join(' ')}`.toLowerCase().includes(q)) && (!conflictsOnly || r.lib.versions.length > 1))
    .sort((a, b) => {
      const d =
        sort.key === 'id' ? a.lib.id.localeCompare(b.lib.id) : sort.key === 'users' ? a.users - b.users : a.lib.versions.length - b.lib.versions.length;
      return (sort.desc ? -d : d) || a.lib.id.localeCompare(b.lib.id);
    });
  const conflicts = rows.filter((r) => r.lib.versions.length > 1).length;

  const header = (key: SortKey, label: string, className?: string) => (
    <TableHead className={className} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'id' }))}>
        {label}
        <ArrowDownUp className={cn('size-3', sort.key !== key && 'opacity-30')} />
      </button>
    </TableHead>
  );

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="libraries-view">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <InputGroup className="max-w-sm">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Filter by coordinate or alias" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter libraries" />
        </InputGroup>
        <div className="flex items-center gap-2">
          <Switch id="conflicts-only" checked={conflictsOnly} onCheckedChange={setConflictsOnly} />
          <Label htmlFor="conflicts-only" className="text-sm">
            Version conflicts only {conflicts > 0 && <Badge variant="destructive" className="ml-1">{conflicts}</Badge>}
          </Label>
        </div>
        <span className="ml-auto text-xs text-muted-foreground">
          {visible.length.toLocaleString()} of {rows.length.toLocaleString()} libraries
        </span>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-background">
            <TableRow>
              {header('id', 'Library')}
              {header('versions', 'Version')}
              {header('users', 'Used by', 'text-right')}
              <TableHead>Configurations</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((r) => (
              <TableRow
                key={r.lib.id}
                data-state={r.lib.id === selectedId ? 'selected' : undefined}
                className="cursor-pointer"
                onClick={() => onSelect(r.lib.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(r.lib.id);
                  }
                }}
                tabIndex={0}
                aria-selected={r.lib.id === selectedId}
              >
                <TableCell className="max-w-[28rem]">
                  <div className="truncate font-mono text-xs">{r.lib.id}</div>
                  {r.lib.aliases[0] && <div className="truncate font-mono text-[11px] text-muted-foreground">{r.lib.aliases.join(', ')}</div>}
                </TableCell>
                <TableCell>
                  {r.lib.versions.length > 1 ? (
                    <Badge variant="destructive" title={r.lib.versions.join(', ')}>
                      {r.lib.versions.length} versions
                    </Badge>
                  ) : (
                    <span className="font-mono text-xs">{r.lib.versions[0] ?? <span className="text-muted-foreground">BOM / platform</span>}</span>
                  )}
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{r.users}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {r.configs.map((c) => (
                      <code key={c} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                        {c}
                      </code>
                    ))}
                    {r.test && <span className="text-[11px] text-muted-foreground">tests only</span>}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {visible.length === 0 && <p className="py-12 text-center text-sm text-muted-foreground">No library matches.</p>}
      </ScrollArea>
    </div>
  );
}
