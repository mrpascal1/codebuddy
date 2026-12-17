import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useTheme } from '@/app/theme/ThemeProvider';
import { levelColor } from '@/app/graph/palette';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, ATTRIBUTE_METRICS, boundsError, DEFAULT_THRESHOLDS, LEVEL_LABEL, METRIC_INFO, METRIC_ORDER, type Bounds, type LevelMetric, type Thresholds } from '@/core/quality/levels';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  thresholds: Thresholds;
  onChange: (t: Thresholds) => void;
}

type Draft = Record<LevelMetric, string[]>;
const toDraft = (t: Thresholds): Draft => Object.fromEntries(METRIC_ORDER.map((k) => [k, t[k].map(String)])) as Draft;

/**
 * Edits the four boundaries of every metric. A change applies as soon as its row is valid; the values are saved
 * with the analysis JSON (only those that differ from the defaults).
 */
export function ThresholdsDialog({ open, onOpenChange, thresholds, onChange }: Props) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState<Draft>(() => toDraft(thresholds));
  useEffect(() => {
    if (open) setDraft(toDraft(thresholds));
    // Only when the dialog opens: while it is open the draft leads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const edit = (k: LevelMetric, i: number, text: string) => {
    const row = [...draft[k]];
    row[i] = text;
    const next = { ...draft, [k]: row };
    setDraft(next);
    const nums = row.map((s) => (s.trim() === '' ? NaN : Number(s)));
    if (!boundsError(nums)) onChange({ ...thresholds, [k]: nums as unknown as Bounds });
  };
  const changed = METRIC_ORDER.some((k) => thresholds[k].some((v, i) => v !== DEFAULT_THRESHOLDS[k][i]));
  const shown = new Set<LevelMetric>();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" data-testid="thresholds-dialog">
        <DialogHeader>
          <DialogTitle>Quality thresholds</DialogTitle>
          <DialogDescription>
            A class reaches a level when its value is at or above that column. Changes apply right away and are saved with the analysis JSON.
          </DialogDescription>
        </DialogHeader>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className="py-1 text-left font-normal">Metric</th>
              {([1, 2, 3, 4] as const).map((l) => (
                <th key={l} className="px-1 py-1 text-left font-normal">
                  <span className="inline-flex items-center gap-1">
                    <span aria-hidden className="inline-block size-2.5 rounded-[2px]" style={{ background: levelColor(l, theme) }} />
                    {LEVEL_LABEL[l]} ≥
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          {ATTRIBUTE_ORDER.map((a) => {
            const metrics = ATTRIBUTE_METRICS[a].filter((k) => !shown.has(k));
            metrics.forEach((k) => shown.add(k));
            return (
              <tbody key={a}>
                <tr>
                  <td colSpan={5} className="pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                    {ATTRIBUTE_LABEL[a]}
                  </td>
                </tr>
                {metrics.map((k) => {
                  const nums = draft[k].map((s) => (s.trim() === '' ? NaN : Number(s)));
                  const err = boundsError(nums);
                  return (
                    <tr key={k} data-testid={`threshold-${k}`}>
                      <td className="py-1 pr-2" title={METRIC_INFO[k].help}>
                        <div>{METRIC_INFO[k].label}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{METRIC_INFO[k].short}</div>
                        {err && (
                          <div className="text-[11px] text-destructive" role="alert">
                            Not applied: {err}
                          </div>
                        )}
                      </td>
                      {draft[k].map((v, i) => (
                        <td key={i} className="px-1 py-1">
                          <Input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            value={v}
                            onChange={(e) => edit(k, i, e.target.value)}
                            aria-label={`${METRIC_INFO[k].label}: ${LEVEL_LABEL[(i + 1) as 1 | 2 | 3 | 4]} from`}
                            aria-invalid={!!err}
                            className={cn('h-7 w-20 font-mono text-xs tabular-nums')}
                            data-testid={`threshold-${k}-${i}`}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
        <DialogFooter className="sm:justify-between">
          <Button
            variant="outline"
            disabled={!changed}
            onClick={() => {
              onChange(DEFAULT_THRESHOLDS);
              setDraft(toDraft(DEFAULT_THRESHOLDS));
            }}
            data-testid="thresholds-reset"
          >
            <RotateCcw data-icon="inline-start" /> Reset to defaults
          </Button>
          <Button onClick={() => onOpenChange(false)} data-testid="thresholds-done">
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
