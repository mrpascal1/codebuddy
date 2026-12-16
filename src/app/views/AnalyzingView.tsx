import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, CircleX, Loader2, RefreshCw, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import type { ProjectSource } from '@/core/fs/types';
import type { ProjectModel } from '@/core/model';
import type { FileKind, ScanOptions } from '@/core/scan/ignore';
import { STAGES, runAnalysis, type PipelineProgress } from '@/app/analysis/runAnalysis';

const KIND_LABEL: Record<FileKind, string> = {
  kotlin: 'Kotlin',
  java: 'Java',
  'gradle-kts': 'Gradle (Kotlin DSL)',
  'gradle-groovy': 'Gradle (Groovy)',
  'version-catalog': 'Version catalogs',
  properties: 'gradle.properties',
  manifest: 'Android manifests',
};

type State = { phase: 'running'; progress: PipelineProgress } | { phase: 'error'; message: string };

interface Props {
  source: ProjectSource;
  options: ScanOptions;
  onDone: (model: ProjectModel) => void;
  onCancel: () => void;
}

/** Runs the analysis with staged progress; cancel stops the worker immediately. */
export function AnalyzingView({ source, options, onDone, onCancel }: Props) {
  const [state, setState] = useState<State>({ phase: 'running', progress: { stage: 'read', done: 0, total: 0, files: {} } });
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ phase: 'running', progress: { stage: 'read', done: 0, total: 0, files: {} } });
    runAnalysis(source, options, (p) => !ac.signal.aborted && setState({ phase: 'running', progress: p }), ac.signal)
      .then((model) => {
        if (!ac.signal.aborted) done.current(model);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) });
      });
    return () => ac.abort();
  }, [source, options, attempt]);

  const cancel = () => {
    abortRef.current?.abort();
    onCancel();
  };

  if (state.phase === 'error') {
    return (
      <main className="flex flex-1 items-center justify-center p-6" data-testid="analysis-error">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle>Analysis failed</CardTitle>
            <CardDescription className="font-mono">{source.name}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Alert variant="destructive">
              <CircleX />
              <AlertTitle>Something went wrong while reading the project</AlertTitle>
              <AlertDescription className="font-mono text-xs break-all">{state.message}</AlertDescription>
            </Alert>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onCancel}>
                <ArrowLeft data-icon="inline-start" /> Back
              </Button>
              <Button onClick={() => setAttempt((a) => a + 1)}>
                <RefreshCw data-icon="inline-start" /> Try again
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  const p = state.progress;
  const current = STAGES.findIndex((s) => s.id === p.stage);
  const counts = Object.entries(p.files).filter(([, n]) => n) as [FileKind, number][];
  const totalFiles = counts.reduce((a, [, n]) => a + n, 0);

  return (
    <main className="flex flex-1 items-center justify-center p-6" data-testid="analyzing">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin text-muted-foreground" /> Analyzing <span className="font-mono">{source.name}</span>
          </CardTitle>
          <CardDescription>Everything runs on this computer. Large projects can take a minute.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <ol className="space-y-3" aria-label="Analysis stages">
            {STAGES.map((s, i) => {
              const status = i < current ? 'done' : i === current ? 'active' : 'pending';
              const pct = status === 'active' && p.total > 0 ? Math.round((p.done / p.total) * 100) : undefined;
              return (
                <li key={s.id} className="space-y-1.5" aria-current={status === 'active' ? 'step' : undefined} data-stage={s.id} data-status={status}>
                  <div className="flex items-center gap-2.5 text-sm">
                    <span
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full border',
                        status === 'done' && 'border-primary bg-primary text-primary-foreground',
                        status === 'active' && 'border-primary',
                      )}
                    >
                      {status === 'done' ? <Check className="size-3" /> : status === 'active' ? <span className="size-1.5 rounded-full bg-primary" /> : null}
                    </span>
                    <span className={cn(status === 'pending' && 'text-muted-foreground')}>{s.label}</span>
                    {status === 'active' && (
                      <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
                        {s.id === 'read' ? `${totalFiles.toLocaleString()} files` : p.total > 0 ? `${p.done.toLocaleString()} / ${p.total.toLocaleString()}` : ''}
                      </span>
                    )}
                  </div>
                  {status === 'active' && pct !== undefined && <Progress value={pct} className="ml-7.5 h-1" aria-label={`${s.label}: ${pct}%`} />}
                </li>
              );
            })}
          </ol>
          {counts.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs" data-testid="scan-counts">
              {counts.map(([k, n]) => (
                <div key={k} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{KIND_LABEL[k]}</dt>
                  <dd className="font-mono tabular-nums">{n.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          )}
          <Button variant="outline" onClick={cancel} data-testid="cancel-analysis">
            <X data-icon="inline-start" /> Cancel
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
