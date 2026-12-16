import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { ProjectSource } from '@/core/fs/types';
import type { FileKind, ScanOptions } from '@/core/scan/ignore';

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
  | { phase: 'scanning'; counts: Partial<Record<FileKind, number>>; total: number }
  | { phase: 'done'; counts: Partial<Record<FileKind, number>>; total: number; ms: number }
  | { phase: 'error'; message: string }
  | { phase: 'cancelled' };

/** Milestone 0: lists the files the analysis will read. Later milestones run the full pipeline here. */
export function ScanView({ source, options, onBack }: { source: ProjectSource; options: ScanOptions; onBack: () => void }) {
  const [state, setState] = useState<State>({ phase: 'scanning', counts: {}, total: 0 });
  const [run, setRun] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    abortRef.current = ac;
    const t0 = performance.now();
    const counts: Partial<Record<FileKind, number>> = {};
    let total = 0;
    let lastPaint = 0;
    setState({ phase: 'scanning', counts: {}, total: 0 });
    (async () => {
      try {
        for await (const f of source.files(options, ac.signal)) {
          counts[f.kind] = (counts[f.kind] ?? 0) + 1;
          total++;
          const now = performance.now();
          if (now - lastPaint > 100) {
            lastPaint = now;
            setState({ phase: 'scanning', counts: { ...counts }, total });
          }
        }
        setState({ phase: 'done', counts, total, ms: performance.now() - t0 });
      } catch (e) {
        if (ac.signal.aborted) setState({ phase: 'cancelled' });
        else setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => ac.abort();
  }, [source, options, run]);

  const counts = 'counts' in state ? state.counts : {};
  return (
    <main className="flex flex-1 items-start justify-center overflow-auto p-6">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {state.phase === 'scanning' && <Loader2 className="size-4 animate-spin" />}
            {source.name}
          </CardTitle>
          <CardDescription data-testid="scan-status">
            {state.phase === 'scanning' && `Reading folder… ${state.total.toLocaleString()} files found`}
            {state.phase === 'done' && `${state.total.toLocaleString()} relevant files in ${Math.round(state.ms)} ms`}
            {state.phase === 'error' && `Could not read the folder: ${state.message}`}
            {state.phase === 'cancelled' && 'Cancelled'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-2" data-testid="scan-counts">
            {(Object.keys(KIND_LABEL) as FileKind[]).map((k) => (
              <div key={k} className="rounded-lg border px-3 py-2" data-kind={k}>
                <dt className="text-xs text-muted-foreground">{KIND_LABEL[k]}</dt>
                <dd className="font-mono text-lg tabular-nums">{(counts[k] ?? 0).toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" onClick={onBack}>
              <ArrowLeft data-icon="inline-start" /> Back
            </Button>
            {state.phase === 'scanning' ? (
              <Button variant="outline" onClick={() => abortRef.current?.abort()}>
                <X data-icon="inline-start" /> Cancel
              </Button>
            ) : (
              source.origin === 'handle' && (
                <Button variant="outline" onClick={() => setRun((r) => r + 1)}>
                  <RefreshCw data-icon="inline-start" /> Re-scan
                </Button>
              )
            )}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
