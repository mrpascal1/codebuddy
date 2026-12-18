import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, CircleX, FolderOpen, FolderSearch, Loader2, MemoryStick, RefreshCw, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import type { ProjectSource } from '@/core/fs/types';
import type { FileKind, ScanOptions } from '@/core/scan/ignore';
import { STAGES, runAnalysis, type Analysed, type PipelineProgress } from '@/app/analysis/runAnalysis';
import { MEMORY_TIPS, NoProjectError, isOutOfMemory } from '@/app/analysis/errors';
import { useFolderPicker } from './useFolderPicker';

const KIND_LABEL: Record<FileKind, string> = {
  kotlin: 'Kotlin',
  java: 'Java',
  'gradle-kts': 'Gradle (Kotlin DSL)',
  'gradle-groovy': 'Gradle (Groovy)',
  'version-catalog': 'Version catalogs',
  properties: 'gradle.properties',
  manifest: 'Android manifests',
};

type State =
  | { phase: 'running'; progress: PipelineProgress }
  | { phase: 'error'; message: string; memory: boolean }
  | { phase: 'no-gradle'; error: NoProjectError };

interface Props {
  source: ProjectSource;
  options: ScanOptions;
  /** Takes ownership of the session worker. */
  onDone: (result: Analysed) => void;
  onCancel: () => void;
  /** The folder had no file CodeBuddy reads: back to the start screen, which says so. */
  onEmpty: (folder?: string) => void;
  /** Another folder was picked from this screen. */
  onOpen: (source: ProjectSource) => void;
}

/** Runs the analysis with staged progress; cancel stops the worker immediately. */
export function AnalyzingView({ source, options, onDone, onCancel, onEmpty, onOpen }: Props) {
  const [state, setState] = useState<State>({ phase: 'running', progress: { stage: 'read', done: 0, total: 0, files: {} } });
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const empty = useRef(onEmpty);
  empty.current = onEmpty;
  const picker = useFolderPicker(onOpen, onEmpty);

  useEffect(() => {
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ phase: 'running', progress: { stage: 'read', done: 0, total: 0, files: {} } });
    runAnalysis(source, options, (p) => !ac.signal.aborted && setState({ phase: 'running', progress: p }), ac.signal)
      .then((result) => {
        if (ac.signal.aborted) result.session.dispose();
        else done.current(result);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        if (e instanceof NoProjectError && e.reason === 'empty') return empty.current(e.folder);
        if (e instanceof NoProjectError) return setState({ phase: 'no-gradle', error: e });
        setState({ phase: 'error', message: e instanceof Error ? e.message : String(e), memory: isOutOfMemory(e) });
      });
    return () => ac.abort();
  }, [source, options, attempt]);

  const cancel = () => {
    abortRef.current?.abort();
    onCancel();
  };

  if (state.phase === 'no-gradle') {
    const found = Object.entries(state.error.found).filter(([, n]) => n) as [FileKind, number][];
    return (
      <main className="flex flex-1 overflow-auto p-6" data-testid="no-gradle">
        <Card className="m-auto w-full max-w-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderSearch className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>
                No Gradle project found in <span className="font-mono">{state.error.folder}</span>
              </span>
            </CardTitle>
            <CardDescription>CodeBuddy needs the build scripts (settings.gradle or build.gradle, Groovy or Kotlin) to find the modules.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Found in this folder</p>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs" data-testid="no-gradle-found">
                {found.map(([k, n]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{KIND_LABEL[k]}</dt>
                    <dd className="font-mono tabular-nums">{n.toLocaleString()}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <p className="text-sm text-muted-foreground">Pick the folder that contains settings.gradle or settings.gradle.kts: usually the one above app/.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={onCancel}>
                <ArrowLeft data-icon="inline-start" /> Back
              </Button>
              <Button onClick={picker.open} data-testid="pick-another">
                <FolderOpen data-icon="inline-start" /> Pick another folder
              </Button>
              {picker.input}
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (state.phase === 'error') {
    return (
      <main className="flex flex-1 overflow-auto p-6" data-testid="analysis-error" data-memory={state.memory || undefined}>
        <Card className="m-auto w-full max-w-lg">
          <CardHeader>
            <CardTitle>{state.memory ? 'The browser ran out of memory' : 'Analysis failed'}</CardTitle>
            <CardDescription className="font-mono">{source.name}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {state.memory ? (
              <Alert>
                <MemoryStick />
                <AlertTitle>This project needs more memory than the tab could get</AlertTitle>
                <AlertDescription>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {MEMORY_TIPS.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                  {state.message && <p className="mt-2 font-mono text-xs break-all">{state.message}</p>}
                </AlertDescription>
              </Alert>
            ) : (
              <Alert variant="destructive">
                <CircleX />
                <AlertTitle>Something went wrong while reading the project</AlertTitle>
                <AlertDescription className="font-mono text-xs break-all">{state.message}</AlertDescription>
              </Alert>
            )}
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
    <main className="flex flex-1 overflow-auto p-6" data-testid="analyzing">
      <Card className="m-auto w-full max-w-lg">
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
