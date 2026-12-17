import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/app/theme/ThemeProvider';
import { levelColor } from '@/app/graph/palette';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, LEVEL_LABEL, LEVELS, type Attribute, type Level } from '@/core/quality/levels';
import type { QualityReport, RowLevels } from '@/core/quality/metrics';
import { LevelBadge } from './LevelBadge';

interface Props {
  report: QualityReport;
  levels: Map<number, RowLevels>;
  selectedUnit?: number;
  onSelect: (unit: number) => void;
  modulePath: (id: string) => string;
}

const ATTRIBUTE_HELP: Record<Attribute, string> = {
  coupling: 'CBO, afferent coupling (Ca) and children (NOC): how tied a class is to others.',
  complexity: 'WMC, most complex method, RFC and inheritance depth: how hard a class is to follow and test.',
  cohesion: 'LCOM4: how many unrelated groups of methods a class holds. High means it does several jobs.',
  size: 'Lines of code, methods and fields.',
};

/** How much of the code sits at each level, per quality attribute, and the classes to look at first. */
export function Overview({ report, levels, selectedUnit, onSelect, modulePath }: Props) {
  // Lines that belong to each class itself (nested classes count on their own), so no line is counted twice.
  const own = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of report.rows) m.set(r.unit, r.u.loc);
    for (const r of report.rows) if (r.u.parent >= 0 && m.has(r.u.parent)) m.set(r.u.parent, Math.max(0, m.get(r.u.parent)! - r.u.loc));
    return m;
  }, [report]);
  const totalLoc = useMemo(() => [...own.values()].reduce((a, b) => a + b, 0), [own]);
  const problematic = report.rows.filter((r) => levels.get(r.unit)?.problematic).length;
  const highly = report.rows.filter((r) => levels.get(r.unit)?.highly).length;
  const worst = useMemo(
    () =>
      [...report.rows]
        .filter((r) => levels.get(r.unit)?.overall !== undefined)
        .sort((a, b) => (levels.get(b.unit)!.overall ?? 0) - (levels.get(a.unit)!.overall ?? 0) || b.u.loc - a.u.loc)
        .slice(0, 10),
    [report, levels],
  );

  return (
    <div className="space-y-4" data-testid="quality-overview">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Classes measured" value={report.rows.length} hint="Classes, interfaces, objects, nested classes and Kotlin files with top-level code." />
        <Stat label="Lines of code" value={totalLoc} hint="Non-blank, non-comment lines in those classes." />
        <Stat label="Problematic" value={problematic} hint="High or very high in coupling, complexity or lack of cohesion." testId="quality-problematic" />
        <Stat label="Highly problematic" value={highly} hint="High or very high in all three. These are listed on the Problems tab." testId="quality-highly" tone={highly > 0 ? 'bad' : undefined} />
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        {ATTRIBUTE_ORDER.map((a) => (
          <Distribution key={a} attribute={a} report={report} levels={levels} own={own} />
        ))}
      </div>

      <section className="space-y-2 rounded-lg border bg-card p-3" data-testid="quality-worst">
        <div>
          <h3 className="text-sm font-medium">Classes to look at first</h3>
          <p className="text-xs text-muted-foreground">Highest overall level (the worst of coupling, complexity and lack of cohesion), then the largest.</p>
        </div>
        {worst.length ? (
          <ol className="divide-y">
            {worst.map((r) => (
              <li key={r.unit}>
                <button
                  type="button"
                  className={cn('flex w-full items-center gap-2 px-1 py-1.5 text-left text-xs hover:bg-muted/60', r.unit === selectedUnit && 'bg-muted')}
                  onClick={() => onSelect(r.unit)}
                  data-testid="quality-worst-row"
                >
                  <LevelBadge level={levels.get(r.unit)?.overall} short className="w-16 justify-center" />
                  <span className="min-w-0 flex-1 truncate font-mono">{r.u.name}</span>
                  <span className="hidden max-w-48 truncate text-muted-foreground sm:block">{modulePath(r.cls.module)}</span>
                  <span className="w-20 shrink-0 text-right text-muted-foreground tabular-nums">{r.u.loc.toLocaleString()} lines</span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing measured under the current filter.</p>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, hint, testId, tone }: { label: string; value: number; hint: string; testId?: string; tone?: 'bad' }) {
  return (
    <div className="rounded-lg border bg-card p-3" title={hint}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('text-2xl font-semibold tabular-nums', tone === 'bad' && 'text-destructive')} data-testid={testId}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}

function Distribution({ attribute, report, levels, own }: { attribute: Attribute; report: QualityReport; levels: Map<number, RowLevels>; own: Map<number, number> }) {
  const { theme } = useTheme();
  const { lines, classes, total, none } = useMemo(() => {
    const lines = [0, 0, 0, 0, 0];
    const classes = [0, 0, 0, 0, 0];
    let none = 0;
    for (const r of report.rows) {
      const l = levels.get(r.unit)?.attr[attribute];
      if (l === undefined) {
        none++;
        continue;
      }
      lines[l] = lines[l]! + (own.get(r.unit) ?? 0);
      classes[l] = classes[l]! + 1;
    }
    return { lines, classes, total: lines.reduce((a, b) => a + b, 0), none };
  }, [attribute, report, levels, own]);
  const pct = (l: Level) => (total ? (lines[l]! / total) * 100 : 0);

  return (
    <section className="space-y-2 rounded-lg border bg-card p-3" data-testid={`quality-dist-${attribute}`}>
      <div>
        <h3 className="text-sm font-medium">{ATTRIBUTE_LABEL[attribute]}</h3>
        <p className="text-xs text-muted-foreground">{ATTRIBUTE_HELP[attribute]}</p>
      </div>
      <div className="flex h-4 w-full gap-[2px]" role="img" aria-label={`${ATTRIBUTE_LABEL[attribute]}: ${LEVELS.map((l) => `${LEVEL_LABEL[l]} ${Math.round(pct(l))}%`).join(', ')} of lines`}>
        {total === 0 ? (
          <div className="h-full w-full rounded bg-muted" />
        ) : (
          LEVELS.filter((l) => lines[l]! > 0).map((l, i, all) => (
            <div
              key={l}
              className={cn('h-full min-w-[3px]', i === 0 && 'rounded-l', i === all.length - 1 && 'rounded-r')}
              style={{ width: `${pct(l)}%`, background: levelColor(l, theme) }}
              title={`${LEVEL_LABEL[l]}: ${classes[l]} classes, ${lines[l]!.toLocaleString()} lines (${pct(l).toFixed(1)}%)`}
              data-level={l}
            />
          ))
        )}
      </div>
      <table className="w-full text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-0.5 text-left font-normal">Level</th>
            <th className="py-0.5 text-right font-normal">Classes</th>
            <th className="py-0.5 text-right font-normal">Lines</th>
            <th className="py-0.5 text-right font-normal">Share of lines</th>
          </tr>
        </thead>
        <tbody>
          {LEVELS.map((l) => (
            <tr key={l} className={cn(classes[l] === 0 && 'text-muted-foreground')}>
              <td className="py-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="inline-block size-2.5 rounded-[2px]" style={{ background: levelColor(l, theme) }} />
                  {LEVEL_LABEL[l]}
                </span>
              </td>
              <td className="py-0.5 text-right tabular-nums">{classes[l]!.toLocaleString()}</td>
              <td className="py-0.5 text-right tabular-nums">{lines[l]!.toLocaleString()}</td>
              <td className="py-0.5 text-right tabular-nums">{pct(l).toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {none > 0 && <p className="text-[11px] text-muted-foreground">{none.toLocaleString()} not measured (e.g. interfaces and Kotlin files have no cohesion).</p>}
    </section>
  );
}
