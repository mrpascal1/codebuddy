import { useEffect, useState } from 'react';
import { CircleCheck, CircleMinus, CircleX, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { runSelfCheck, type CheckResult } from './selfCheck';

const ICON = {
  pass: <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-label="Passed" />,
  fail: <CircleX className="size-4 text-destructive" aria-label="Failed" />,
  unavailable: <CircleMinus className="size-4 text-muted-foreground" aria-label="Not available" />,
};

export function SystemCheckDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [results, setResults] = useState<CheckResult[] | null>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    setResults(null);
    try {
      setResults(await runSelfCheck());
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (open && !results && !running) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>System check</DialogTitle>
          <DialogDescription>What this browser supports. Everything runs locally; nothing is uploaded or stored.</DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-lg border" data-testid="self-check">
          {(results ?? []).map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-3 py-2.5" data-check={r.id} data-status={r.status}>
              <span className="mt-0.5">{ICON[r.status]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{r.label}</span>
                  {r.ms !== undefined && <span className="font-mono text-xs text-muted-foreground">{Math.round(r.ms)} ms</span>}
                </div>
                <p className="text-xs text-muted-foreground">{r.detail}</p>
              </div>
            </li>
          ))}
          {running && (
            <li className="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Running checks…
            </li>
          )}
        </ul>
        <div className="flex justify-end">
          <Button variant="outline" onClick={run} disabled={running}>
            Run again
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
