import { Fragment, useMemo, useState } from 'react';
import { ArrowDownUp, ChevronRight, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { METRIC_INFO, type Level, type LevelMetric } from '@/core/quality/levels';
import type { ClassRow, QualityReport, RowLevels } from '@/core/quality/metrics';
import { LevelBadge, LevelDot } from './LevelBadge';

const PAGE = 100;

interface Column {
  key: string;
  label: string;
  help: string;
  value: (r: ClassRow, lv: RowLevels | undefined) => number | string | undefined;
  level?: (lv: RowLevels | undefined) => Level | undefined;
  numeric?: boolean;
  show?: (r: ClassRow, v: number) => string;
}

const metricCol = (k: LevelMetric, extra?: Partial<Column>): Column => ({
  key: k,
  label: METRIC_INFO[k].short,
  help: `${METRIC_INFO[k].label}. ${METRIC_INFO[k].help}`,
  value: (r) => r.m[k],
  level: (lv) => lv?.metric[k],
  numeric: true,
  ...extra,
});

/** A class row: name, where, overall level, then every metric. */
export function classColumns(modulePath: (id: string) => string): Column[] {
  return [
    { key: 'name', label: 'Class', help: 'Class, interface, object or Kotlin file (top-level functions); nested classes sit under their outer class', value: (r) => r.u.name },
    { key: 'module', label: 'Module', help: 'Gradle module', value: (r) => modulePath(r.cls.module) },
    { key: 'overall', label: 'Overall', help: 'Worst of coupling, complexity and lack of cohesion', value: (_, lv) => lv?.overall, level: (lv) => lv?.overall, numeric: true },
    metricCol('loc'),
    metricCol('nom'),
    metricCol('nof'),
    metricCol('wmc'),
    metricCol('maxCc'),
    metricCol('rfc', { label: 'RFC≈' }),
    metricCol('dit', { show: (r, v) => (r.ditExt ? `≥${v}` : String(v)) }),
    metricCol('cbo'),
    metricCol('ca'),
    { key: 'ce', label: 'Ce', help: 'Efferent coupling: distinct project classes it uses', value: (r) => r.ce, numeric: true },
    { key: 'cboLib', label: 'CBO-lib', help: 'Distinct outside classes (libraries, JDK, Android) it uses', value: (r) => r.cboLib, numeric: true },
    metricCol('noc'),
    metricCol('lcom4'),
  ];
}

interface Props {
  report: QualityReport;
  levels: Map<number, RowLevels>;
  modulePath: (id: string) => string;
  selectedUnit?: number;
  onSelect: (unit: number) => void;
  problematicOnly: boolean;
  onProblematicOnly: (v: boolean) => void;
}

/** Every measured class, sortable; nested classes fold under their outer class unless a filter is on. */
export function ClassTable({ report, levels, modulePath, selectedUnit, onSelect, problematicOnly, onProblematicOnly }: Props) {
  const columns = useMemo(() => classColumns(modulePath), [modulePath]);
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: 'overall', desc: true });
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const q = query.trim().toLowerCase();
  const flat = !!q || problematicOnly;
  const col = columns.find((c) => c.key === sort.key) ?? columns[0]!;

  const cmp = useMemo(() => {
    return (a: ClassRow, b: ClassRow) => {
      const va = col.value(a, levels.get(a.unit));
      const vb = col.value(b, levels.get(b.unit));
      if (va === undefined || vb === undefined) return va === vb ? a.u.name.localeCompare(b.u.name) : va === undefined ? 1 : -1;
      const d = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return (sort.desc ? -d : d) || b.u.loc - a.u.loc || a.u.name.localeCompare(b.u.name);
    };
  }, [col, sort.desc, levels]);

  const { top, kids } = useMemo(() => {
    const kids = new Map<number, ClassRow[]>();
    let top: ClassRow[] = [];
    if (flat) {
      top = report.rows.filter(
        (r) => (!problematicOnly || levels.get(r.unit)?.problematic) && (!q || r.u.name.toLowerCase().includes(q) || modulePath(r.cls.module).toLowerCase().includes(q)),
      );
    } else {
      for (const r of report.rows) {
        const parent = r.u.parent >= 0 && report.byUnit.has(r.u.parent) ? r.u.parent : -1;
        if (parent < 0) top.push(r);
        else {
          const l = kids.get(parent);
          if (l) l.push(r);
          else kids.set(parent, [r]);
        }
      }
      for (const l of kids.values()) l.sort(cmp);
    }
    return { top: top.sort(cmp), kids };
  }, [report, levels, flat, problematicOnly, q, cmp, modulePath]);

  const toggle = (unit: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(unit)) n.delete(unit);
      else n.add(unit);
      return n;
    });

  const renderRow = (r: ClassRow, depth: number): React.ReactNode => {
    const lv = levels.get(r.unit);
    const children = flat ? undefined : kids.get(r.unit);
    const isOpen = open.has(r.unit);
    return (
      <Fragment key={r.unit}>
        <TableRow data-state={r.unit === selectedUnit ? 'selected' : undefined} className="cursor-pointer" onClick={() => onSelect(r.unit)} data-testid="quality-row" data-unit={r.unit}>
          {columns.map((c, i) => {
            const v = c.value(r, lv);
            if (i === 0) {
              return (
                <TableCell key={c.key} className="max-w-80 font-mono text-xs font-medium">
                  <span className="flex min-w-0 items-center gap-1" style={{ paddingLeft: depth * 16 }}>
                    {children ? (
                      <button
                        type="button"
                        className="rounded p-0.5 hover:bg-muted"
                        aria-label={`${isOpen ? 'Hide' : 'Show'} ${children.length} nested in ${r.u.name}`}
                        aria-expanded={isOpen}
                        onClick={(e) => (e.stopPropagation(), toggle(r.unit))}
                        data-testid="quality-row-toggle"
                      >
                        <ChevronRight className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
                      </button>
                    ) : (
                      <span className="w-[18px] shrink-0" />
                    )}
                    <button type="button" className="truncate text-left hover:underline" onClick={(e) => (e.stopPropagation(), onSelect(r.unit))}>
                      {depth > 0 ? r.u.name.slice(r.u.name.lastIndexOf('.') + 1) : r.u.name}
                    </button>
                    {r.u.kind !== 'class' && <span className="shrink-0 font-sans text-[10px] font-normal text-muted-foreground">{r.u.kind === 'file' ? 'file' : r.u.kind}</span>}
                  </span>
                </TableCell>
              );
            }
            if (c.key === 'overall') {
              return (
                <TableCell key={c.key} className="text-right">
                  <LevelBadge level={lv?.overall} short />
                </TableCell>
              );
            }
            if (!c.numeric) {
              return (
                <TableCell key={c.key} className="max-w-48 truncate text-xs text-muted-foreground">
                  {v}
                </TableCell>
              );
            }
            const level = c.level?.(lv);
            return (
              <TableCell key={c.key} className="text-right font-mono text-xs tabular-nums">
                {v === undefined ? (
                  <span className="text-muted-foreground" title="Not meaningful for this class">
                    –
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    {c.level && <LevelDot level={level} />}
                    {c.show ? c.show(r, v as number) : (v as number).toLocaleString()}
                  </span>
                )}
              </TableCell>
            );
          })}
        </TableRow>
        {children && isOpen && children.map((k) => renderRow(k, depth + 1))}
      </Fragment>
    );
  };

  return (
    <div className="space-y-2" data-testid="quality-classes">
      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="max-w-sm">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Filter by class or module" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter classes" data-testid="quality-filter" />
        </InputGroup>
        <div className="flex items-center gap-2">
          <Switch id="problematic-only" checked={problematicOnly} onCheckedChange={onProblematicOnly} data-testid="quality-problematic-only" />
          <Label htmlFor="problematic-only" className="text-xs font-normal">
            Problematic only
          </Label>
        </div>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{top.length.toLocaleString()} classes</span>
      </div>
      <div className="rounded-lg border">
        <Table data-testid="quality-table">
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.key} className={cn(c.numeric && 'text-right')} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button
                    type="button"
                    title={c.help}
                    className={cn('inline-flex items-center gap-1 hover:text-foreground', c.numeric && 'flex-row-reverse')}
                    onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : !!c.numeric }))}
                    data-testid={`quality-sort-${c.key}`}
                  >
                    {c.label}
                    <ArrowDownUp className={cn('size-3', sort.key !== c.key && 'opacity-30')} />
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>{top.slice(0, limit).map((r) => renderRow(r, 0))}</TableBody>
        </Table>
      </div>
      {top.length > limit && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, top.length - limit)} more of {top.length - limit}
          </Button>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">RFC≈ is approximate: called methods are matched by name. DIT ≥ n: the class extends one from a library, whose own depth isn&rsquo;t known.</p>
    </div>
  );
}
