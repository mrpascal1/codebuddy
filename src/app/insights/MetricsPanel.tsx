import { useMemo, useState } from 'react';
import { ArrowDownUp, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import type { MetricsReport, ModuleMetrics, PackageMetrics } from '@/core/analysis/metrics';
import { codeIndex, shortPackage } from '@/core/graph/codeGraph';
import type { ProjectModel } from '@/core/model';

export type MetricsLevel = 'modules' | 'packages';

const PAGE = 300;

interface Column<T> {
  key: string;
  label: string;
  /** Header tooltip: what the number means. */
  help: string;
  value: (r: T) => number | string | undefined;
  numeric?: boolean;
  format?: (v: number) => string;
}

const fmt2 = (v: number) => v.toFixed(2);
const int = (v: number) => v.toLocaleString();

const MODULE_COLUMNS: Column<ModuleMetrics & { path: string }>[] = [
  { key: 'path', label: 'Module', help: 'Gradle module', value: (r) => r.path },
  { key: 'fanIn', label: 'Fan-in', help: 'Project modules that depend on it directly', value: (r) => r.fanIn, numeric: true, format: int },
  { key: 'fanOut', label: 'Fan-out', help: 'Project modules it depends on directly', value: (r) => r.fanOut, numeric: true, format: int },
  { key: 'instability', label: 'Instability', help: 'Fan-out ÷ (fan-in + fan-out). 0 = stable, only depended on; 1 = only depends on others', value: (r) => r.instability, numeric: true, format: fmt2 },
  { key: 'depth', label: 'Depth', help: 'Longest chain of module dependencies below it', value: (r) => r.depth, numeric: true, format: int },
  { key: 'dependents', label: 'Affects', help: 'Modules that depend on it directly or through others: what a change here can reach', value: (r) => r.dependents, numeric: true, format: int },
  { key: 'libraries', label: 'Libraries', help: 'Library dependencies in production scope', value: (r) => r.libraries, numeric: true, format: int },
  { key: 'files', label: 'Files', help: 'Production Java and Kotlin files', value: (r) => r.files, numeric: true, format: int },
  { key: 'lines', label: 'Lines', help: 'Lines in production Java and Kotlin files', value: (r) => r.lines, numeric: true, format: int },
  { key: 'classes', label: 'Classes', help: 'Production classes, interfaces and objects', value: (r) => r.classes, numeric: true, format: int },
];

const PACKAGE_COLUMNS: Column<PackageMetrics & { label: string; path: string }>[] = [
  { key: 'label', label: 'Package', help: 'Package of production code in one module', value: (r) => r.label },
  { key: 'path', label: 'Module', help: 'Gradle module', value: (r) => r.path },
  { key: 'fanIn', label: 'Fan-in', help: 'Packages whose classes use a class in it', value: (r) => r.fanIn, numeric: true, format: int },
  { key: 'fanOut', label: 'Fan-out', help: 'Packages it uses classes from', value: (r) => r.fanOut, numeric: true, format: int },
  { key: 'instability', label: 'Instability', help: 'Fan-out ÷ (fan-in + fan-out)', value: (r) => r.instability, numeric: true, format: fmt2 },
  { key: 'classes', label: 'Classes', help: 'Production classes, interfaces and objects', value: (r) => r.classes, numeric: true, format: int },
  { key: 'lines', label: 'Lines', help: 'Lines in its production files', value: (r) => r.lines, numeric: true, format: int },
];

interface Props {
  model: ProjectModel;
  metrics: MetricsReport;
  level: MetricsLevel;
  onLevel: (l: MetricsLevel) => void;
  selectedId?: string;
  onModule: (id: string) => void;
  onPackage: (id: string) => void;
}

export function MetricsPanel({ model, metrics, level, onLevel, selectedId, onModule, onPackage }: Props) {
  const path = useMemo(() => new Map(model.modules.map((m) => [m.id, m.build ? `${m.build} ${m.path}` : m.path])), [model]);
  const idx = codeIndex(model);
  const moduleRows = useMemo(() => metrics.modules.map((m) => ({ ...m, path: path.get(m.id) ?? m.id })), [metrics, path]);
  const packageRows = useMemo(
    () => metrics.packages.map((p) => ({ ...p, label: idx ? shortPackage(idx, p.package) : p.package || '(default package)', path: path.get(p.module) ?? p.module })),
    [metrics, path, idx],
  );
  const top = [...metrics.modules].sort((a, b) => b.dependents - a.dependents || b.fanIn - a.fanIn).slice(0, 3);
  const largest = [...metrics.modules].sort((a, b) => b.lines - a.lines).slice(0, 3);

  return (
    <div className="space-y-4" data-testid="metrics-panel">
      <div className="grid gap-3 lg:grid-cols-3">
        <SummaryCard title="Longest dependency chain" help="The build's critical path: each module waits for the one after it.">
          {metrics.longestChain.length ? (
            <ol className="flex flex-wrap items-center gap-1 font-mono text-xs" data-testid="longest-chain">
              {metrics.longestChain.map((id, i) => (
                <li key={id} className="flex items-center gap-1">
                  {i > 0 && <span className="text-muted-foreground">→</span>}
                  <button type="button" className="rounded border bg-muted/40 px-1.5 py-0.5 hover:bg-muted" onClick={() => onModule(id)}>
                    {path.get(id) ?? id}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-muted-foreground">No module depends on another.</p>
          )}
        </SummaryCard>
        <SummaryCard title="Changes here reach the most" help="Modules with the most direct and indirect dependents.">
          <RankList items={top.map((m) => ({ id: m.id, label: path.get(m.id) ?? m.id, value: `${m.dependents} modules` }))} onPick={onModule} />
        </SummaryCard>
        <SummaryCard title="Largest" help="Lines of production Java and Kotlin.">
          <RankList items={largest.filter((m) => m.lines > 0).map((m) => ({ id: m.id, label: path.get(m.id) ?? m.id, value: `${m.lines.toLocaleString()} lines` }))} onPick={onModule} />
        </SummaryCard>
      </div>
      <ToggleGroup type="single" variant="outline" size="sm" value={level} onValueChange={(v) => v && onLevel(v as MetricsLevel)} aria-label="Metrics for" data-testid="metrics-level">
        <ToggleGroupItem value="modules" data-testid="metrics-level-modules">
          Modules <span className="font-mono tabular-nums">{metrics.modules.length}</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="packages" data-testid="metrics-level-packages" disabled={!metrics.packages.length}>
          Packages <span className="font-mono tabular-nums">{metrics.packages.length}</span>
        </ToggleGroupItem>
      </ToggleGroup>
      {level === 'modules' ? (
        <SortableTable key="m" rows={moduleRows} columns={MODULE_COLUMNS} idOf={(r) => r.id} selectedId={selectedId} onPick={(r) => onModule(r.id)} defaultSort="dependents" testId="module-metrics" />
      ) : (
        <SortableTable key="p" rows={packageRows} columns={PACKAGE_COLUMNS} idOf={(r) => r.id} selectedId={selectedId} onPick={(r) => onPackage(r.id)} defaultSort="fanIn" testId="package-metrics" />
      )}
    </div>
  );
}

function SummaryCard({ title, help, children }: { title: string; help: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border bg-card p-3">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-xs text-muted-foreground">{help}</p>
      </div>
      {children}
    </section>
  );
}

function RankList({ items, onPick }: { items: { id: string; label: string; value: string }[]; onPick: (id: string) => void }) {
  if (!items.length) return <p className="text-xs text-muted-foreground">Nothing to rank.</p>;
  return (
    <ol className="space-y-1">
      {items.map((it) => (
        <li key={it.id} className="flex items-center justify-between gap-2 text-xs">
          <button type="button" className="truncate font-mono hover:underline" onClick={() => onPick(it.id)}>
            {it.label}
          </button>
          <span className="shrink-0 text-muted-foreground tabular-nums">{it.value}</span>
        </li>
      ))}
    </ol>
  );
}

function SortableTable<T>({
  rows,
  columns,
  idOf,
  selectedId,
  onPick,
  defaultSort,
  testId,
}: {
  rows: T[];
  columns: Column<T>[];
  idOf: (r: T) => string;
  selectedId?: string;
  onPick: (r: T) => void;
  defaultSort: string;
  testId: string;
}) {
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: defaultSort, desc: true });
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const col = columns.find((c) => c.key === sort.key) ?? columns[0]!;
  const q = query.trim().toLowerCase();
  const sorted = useMemo(() => {
    const text = columns.filter((c) => !c.numeric);
    const list = q ? rows.filter((r) => text.some((c) => String(c.value(r) ?? '').toLowerCase().includes(q))) : rows;
    return [...list].sort((a, b) => {
      const va = col.value(a);
      const vb = col.value(b);
      // Missing values (e.g. instability of an isolated module) always sort last.
      if (va === undefined || vb === undefined) return va === vb ? 0 : va === undefined ? 1 : -1;
      const d = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return (sort.desc ? -d : d) || String(columns[0]!.value(a)).localeCompare(String(columns[0]!.value(b)));
    });
  }, [rows, columns, col, sort.desc, q]);

  return (
    <div className="space-y-2">
      <InputGroup className="max-w-sm">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput placeholder="Filter by name" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter metrics" />
      </InputGroup>
      <div className="rounded-lg border">
        <Table data-testid={testId}>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.key} className={cn(c.numeric && 'text-right')} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button
                    type="button"
                    title={c.help}
                    className={cn('inline-flex items-center gap-1 hover:text-foreground', c.numeric && 'flex-row-reverse')}
                    onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : !!c.numeric }))}
                  >
                    {c.label}
                    <ArrowDownUp className={cn('size-3', sort.key !== c.key && 'opacity-30')} />
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.slice(0, limit).map((r) => {
              const id = idOf(r);
              return (
                <TableRow key={id} data-state={id === selectedId ? 'selected' : undefined} className="cursor-pointer" onClick={() => onPick(r)} data-testid="metrics-row" data-id={id}>
                  {columns.map((c, i) => {
                    const v = c.value(r);
                    return (
                      <TableCell key={c.key} className={cn(c.numeric ? 'text-right font-mono tabular-nums' : 'max-w-80 truncate font-mono text-xs', i === 0 && 'font-medium')}>
                        {i === 0 ? (
                          <button type="button" className="truncate text-left hover:underline" onClick={(e) => (e.stopPropagation(), onPick(r))}>
                            {String(v)}
                          </button>
                        ) : v === undefined ? (
                          <span className="text-muted-foreground" title="Nothing depends on it and it depends on nothing">
                            –
                          </span>
                        ) : typeof v === 'number' ? (
                          (c.format ?? int)(v)
                        ) : (
                          v
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {sorted.length > limit && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, sorted.length - limit)} more of {sorted.length - limit}
          </Button>
        </div>
      )}
    </div>
  );
}
