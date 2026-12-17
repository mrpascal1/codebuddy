import { useMemo, useState } from 'react';
import { Shapes } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/app/theme/ThemeProvider';
import { levelColor } from '@/app/graph/palette';
import { EvidenceLine, SectionTitle } from '@/app/workspace/parts';
import type { ProjectModel } from '@/core/model';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, LEVEL_LABEL, METRIC_INFO, METRIC_ORDER, type Thresholds } from '@/core/quality/levels';
import type { QualityReport, RowLevels } from '@/core/quality/metrics';
import { LevelBadge } from './LevelBadge';

interface Props {
  model: ProjectModel;
  unit: number;
  report: QualityReport;
  levels: Map<number, RowLevels>;
  thresholds: Thresholds;
  onSelect: (unit: number) => void;
  onOpenCode: (classIndex: number) => void;
  onModule: (id: string) => void;
}

const KIND: Record<string, string> = { class: 'Class', interface: 'Interface', enum: 'Enum', annotation: 'Annotation', object: 'Object', record: 'Record', file: 'Kotlin file' };
const METHODS_PAGE = 40;

/** One class's levels, a bar per metric (CodeMR's metric chart) and its methods by complexity. */
export function QualityInspector({ model, unit, report, levels, thresholds, onSelect, onOpenCode, onModule }: Props) {
  const { theme } = useTheme();
  const [all, setAll] = useState(false);
  const row = report.byUnit.get(unit);
  const lv = levels.get(unit);
  const methods = useMemo(() => [...(row?.u.methods ?? [])].sort((a, b) => b.cc - a.cc || b.loc - a.loc || a.line - b.line), [row]);
  if (!row || !lv) {
    return <p className="p-3 text-sm text-muted-foreground">This class isn&rsquo;t shown under the current filters.</p>;
  }
  const code = model.code!;
  const file = code.files[row.cls.file];
  const parent = row.u.parent >= 0 ? report.byUnit.get(row.u.parent) : undefined;
  const module = model.modules.find((m) => m.id === row.cls.module);

  return (
    <div className="space-y-4 p-3" data-testid="quality-details" data-unit={unit}>
      <div>
        <h2 className="font-mono text-base font-semibold break-all">{row.u.name}</h2>
        <p className="mt-0.5 font-mono text-[11px] break-all text-muted-foreground">{row.cls.package || '(default package)'}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">{KIND[row.u.kind] ?? row.u.kind}</Badge>
          {file && <Badge variant="outline">{file.lang === 'kotlin' ? 'Kotlin' : 'Java'}</Badge>}
          {lv.highly ? (
            <Badge variant="outline" className="border-destructive/50 text-destructive">
              Highly problematic
            </Badge>
          ) : lv.problematic ? (
            <Badge variant="outline">Problematic</Badge>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onOpenCode(row.u.cls)} data-testid="quality-open-code">
            <Shapes data-icon="inline-start" /> Open in Code graph
          </Button>
        </div>
      </div>
      {file && <EvidenceLine ev={{ file: file.path, line: row.u.line, text: '' }} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Module</dt>
        <dd>
          <button type="button" className="font-mono hover:underline" onClick={() => onModule(row.cls.module)}>
            {module?.path ?? row.cls.module}
          </button>
        </dd>
        {parent && (
          <>
            <dt className="text-muted-foreground">Nested in</dt>
            <dd>
              <button type="button" className="font-mono hover:underline" onClick={() => onSelect(parent.unit)}>
                {parent.u.name}
              </button>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Lines</dt>
        <dd className="tabular-nums">
          {row.u.line}–{row.u.endLine}
        </dd>
      </dl>

      <section className="space-y-2">
        <SectionTitle>Quality</SectionTitle>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs" data-testid="quality-attributes">
          <span className="font-medium">Overall</span>
          <LevelBadge level={lv.overall} className="justify-self-start" />
          {ATTRIBUTE_ORDER.map((a) => (
            <FragmentRow key={a} label={ATTRIBUTE_LABEL[a]}>
              <LevelBadge level={lv.attr[a]} className="justify-self-start" />
            </FragmentRow>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <SectionTitle>Metrics</SectionTitle>
        <ul className="space-y-1.5" data-testid="quality-metric-chart">
          {METRIC_ORDER.map((k) => {
            const v = row.m[k];
            const l = lv.metric[k];
            const max = thresholds[k][3];
            return (
              <li key={k} className="grid grid-cols-[3.5rem_1fr_3.5rem] items-center gap-2 text-xs" title={`${METRIC_INFO[k].label}: ${METRIC_INFO[k].help}`}>
                <span className="font-mono text-muted-foreground">{METRIC_INFO[k].short}</span>
                <span className="relative h-2 rounded-full bg-muted" aria-hidden>
                  {v !== undefined && <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, Math.max(3, (v / max) * 100))}%`, background: levelColor(l, theme) }} />}
                </span>
                <span className="text-right font-mono tabular-nums" aria-label={`${METRIC_INFO[k].label} ${v ?? 'not measured'}${l !== undefined ? `, ${LEVEL_LABEL[l]}` : ''}`}>
                  {v === undefined ? '–' : k === 'dit' && row.ditExt ? `≥${v}` : v.toLocaleString()}
                </span>
              </li>
            );
          })}
        </ul>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pt-1 text-xs">
          <dt className="text-muted-foreground">Uses (Ce)</dt>
          <dd className="tabular-nums">{row.ce} project classes</dd>
          <dt className="text-muted-foreground">Library classes</dt>
          <dd className="tabular-nums">{row.cboLib}</dd>
          <dt className="text-muted-foreground">Static</dt>
          <dd className="tabular-nums">
            {row.u.nosm} methods, {row.u.nosf} fields
          </dd>
          <dt className="text-muted-foreground">Overrides</dt>
          <dd className="tabular-nums">{row.u.norm} methods</dd>
        </dl>
        <p className="text-[11px] text-muted-foreground">Bars run up to the &ldquo;very high&rdquo; threshold. RFC is approximate (calls matched by name){row.u.parent >= 0 ? '; Ca isn’t counted for nested classes' : ''}.</p>
      </section>

      <section className="space-y-2">
        <SectionTitle count={methods.length}>Methods</SectionTitle>
        {methods.length ? (
          <table className="w-full text-xs" data-testid="quality-methods">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-0.5 text-left font-normal">Method</th>
                <th className="py-0.5 text-right font-normal" title="Cyclomatic complexity">
                  CC
                </th>
                <th className="py-0.5 text-right font-normal" title="Lines of code">
                  LOC
                </th>
                <th className="py-0.5 text-right font-normal" title="Deepest nesting">
                  Nest
                </th>
                <th className="py-0.5 text-right font-normal" title="Parameters">
                  Par
                </th>
              </tr>
            </thead>
            <tbody>
              {(all ? methods : methods.slice(0, METHODS_PAGE)).map((m, i) => (
                <tr key={`${m.name}:${m.line}:${i}`} className="border-t align-top" data-testid="quality-method">
                  <td className="py-1 pr-2">
                    <div className="font-mono break-all">
                      {m.name}
                      {m.static && <span className="ml-1 font-sans text-[10px] text-muted-foreground">static</span>}
                      {m.override && <span className="ml-1 font-sans text-[10px] text-muted-foreground">override</span>}
                    </div>
                    {file && <div className="font-mono text-[10px] text-muted-foreground">{`${file.path.slice(file.path.lastIndexOf('/') + 1)}:${m.line}`}</div>}
                  </td>
                  <td className="py-1 text-right font-mono tabular-nums">{m.cc}</td>
                  <td className="py-1 text-right font-mono tabular-nums">{m.loc}</td>
                  <td className="py-1 text-right font-mono tabular-nums">{m.depth}</td>
                  <td className="py-1 text-right font-mono tabular-nums">{m.params}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-xs text-muted-foreground">No methods.</p>
        )}
        {!all && methods.length > METHODS_PAGE && (
          <Button variant="outline" size="xs" onClick={() => setAll(true)}>
            Show all {methods.length}
          </Button>
        )}
      </section>
    </div>
  );
}

function FragmentRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <span className="text-muted-foreground">{label}</span>
      {children}
    </>
  );
}
