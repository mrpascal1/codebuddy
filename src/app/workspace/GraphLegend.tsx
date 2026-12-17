import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Module, ModuleKind } from '@/core/model';
import { KIND_LABEL, KIND_ORDER, RAMP_STEPS, highlightColors, kindColor, rampColor } from '@/app/graph/palette';
import { useTheme } from '@/app/theme/ThemeProvider';

/** Names every module kind on screen and explains line styles, so colour never carries meaning alone. */
export interface MetricLegend {
  label: string;
  /** Text at the low and high ends of the ramp. */
  low: string;
  high: string;
  /** Some modules have no value (grey). */
  missing?: string;
}

export function GraphLegend({ modules, cycles, metric }: { modules: Module[]; cycles?: boolean; metric?: MetricLegend }) {
  const { theme } = useTheme();
  // Starts collapsed so it never covers nodes on first view; every node also carries a text label.
  const [open, setOpen] = useState(false);
  const present = new Set(modules.map((m) => m.kind));
  const kinds = ([...KIND_ORDER, 'root', 'unknown'] as ModuleKind[]).filter((k) => present.has(k));
  const hl = highlightColors(theme);
  return (
    <div className="absolute bottom-3 left-3 max-w-[16rem] rounded-lg border bg-card/95 text-xs shadow-sm backdrop-blur" data-testid="legend">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 font-medium">
        Legend
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="space-y-3 border-t px-3 py-2.5">
          {metric ? (
            <div data-testid="metric-legend">
              <p className="mb-1.5 text-muted-foreground">Colour: {metric.label}</p>
              <div className="flex items-center gap-1.5">
                <span className="tabular-nums">{metric.low}</span>
                <span className="flex">
                  {Array.from({ length: RAMP_STEPS }, (_, i) => (
                    <span key={i} className="inline-block h-3 w-5 border-y-[1.5px] first:rounded-l-[4px] first:border-l-[1.5px] last:rounded-r-[4px] last:border-r-[1.5px]" style={{ borderColor: rampColor(i, theme), background: `color-mix(in srgb, ${rampColor(i, theme)} 30%, transparent)` }} />
                  ))}
                </span>
                <span className="tabular-nums">{metric.high}</span>
              </div>
              {metric.missing && (
                <p className="mt-1.5 flex items-center gap-2 text-muted-foreground">
                  <span className="inline-block h-3 w-5 rounded-[4px] border-[1.5px] border-dashed" style={{ borderColor: kindColor('unknown', theme) }} />
                  {metric.missing}
                </p>
              )}
            </div>
          ) : (
            <ul className="space-y-1">
              {kinds.map((k) => (
                <li key={k} className="flex items-center gap-2">
                  <span className="inline-block h-3 w-5 rounded-[4px] border-[1.5px]" style={{ borderColor: kindColor(k, theme), background: `color-mix(in srgb, ${kindColor(k, theme)} 14%, transparent)` }} />
                  {KIND_LABEL[k]}
                </li>
              ))}
            </ul>
          )}
          <ul className="space-y-1">
            <LineItem label="api" width={2.5} />
            <LineItem label="implementation" width={1.5} />
            <LineItem label="compileOnly, runtimeOnly, other" width={1.5} dash="5 3" />
            <LineItem label="Tests only" width={1.5} dash="1.5 2.5" />
            <LineItem label="Conditional (inferred)" width={1.5} dash="1.5 4" faded />
            {cycles && <LineItem label="Part of a cycle (production)" width={2} color="var(--destructive)" />}
          </ul>
          <ul className="space-y-1">
            <LineItem label="Selected: depends on" width={2.5} color={hl.out} />
            <LineItem label="Selected: used by" width={2.5} color={hl.in} />
          </ul>
        </div>
      )}
    </div>
  );
}

function LineItem({ label, width, dash, color, faded }: { label: string; width: number; dash?: string; color?: string; faded?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <svg width="20" height="8" aria-hidden="true" className={cn('shrink-0 text-muted-foreground', faded && 'opacity-60')}>
        <line x1="1" y1="4" x2="19" y2="4" stroke={color ?? 'currentColor'} strokeWidth={width} strokeDasharray={dash} />
      </svg>
      {label}
    </li>
  );
}
