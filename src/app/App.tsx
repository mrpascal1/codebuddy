import { useEffect, useRef, useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { ThemeProvider } from '@/app/theme/ThemeProvider';
import { AppHeader } from '@/app/shell/AppHeader';
import { SystemCheckDialog } from '@/app/system/SystemCheckDialog';
import { AboutDialog } from '@/app/about/AboutDialog';
import { AnalyzingView } from '@/app/views/AnalyzingView';
import { HomeView } from '@/app/views/HomeView';
import { Workspace } from '@/app/workspace/Workspace';
import type { ProjectSource } from '@/core/fs/types';
import { DEFAULT_FILTER, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { DEFAULT_SCAN_OPTIONS, type ScanOptions } from '@/core/scan/ignore';
import type { Snapshot } from '@/core/snapshot';
import type { ArchRule } from '@/core/analysis/rules';
import type { Thresholds } from '@/core/quality/levels';
import { AnalysisSession } from '@/app/analysis/session';
import { ErrorBoundary } from '@/app/shell/ErrorBoundary';

type Screen =
  /** `empty`: the folder just opened had nothing to read (its name, '' when unknown). */
  | { kind: 'home'; empty?: string }
  | { kind: 'analyzing'; source: ProjectSource }
  | { kind: 'workspace'; model: ProjectModel; session: AnalysisSession; filter: GraphFilter; origin: string; source?: ProjectSource; run: number };

let runs = 0;

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'home' });
  const [options, setOptions] = useState<ScanOptions>(DEFAULT_SCAN_OPTIONS);
  const [checkOpen, setCheckOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const openAbout = () => setAboutOpen(true);
  // The filter of the workspace being re-scanned carries over to the new result.
  const [carryFilter, setCarryFilter] = useState<GraphFilter>(DEFAULT_FILTER);
  // Architecture rules belong to the session: they survive a re-scan, and a snapshot brings its own.
  const [rules, setRules] = useState<ArchRule[]>([]);
  // Edited quality thresholds (only those that differ from the defaults), kept like rules.
  const [thresholds, setThresholds] = useState<Partial<Thresholds>>({});

  // Each workspace owns a worker holding its model; it stops when the workspace goes away.
  const session = screen.kind === 'workspace' ? screen.session : undefined;
  const lastSession = useRef<AnalysisSession | undefined>(undefined);
  useEffect(() => {
    if (lastSession.current && lastSession.current !== session) lastSession.current.dispose();
    lastSession.current = session;
  }, [session]);
  useEffect(() => () => lastSession.current?.dispose(), []);

  const openFolder = (source: ProjectSource) => {
    setCarryFilter(DEFAULT_FILTER);
    setRules([]);
    setThresholds({});
    setScreen({ kind: 'analyzing', source });
  };

  const openSnapshot = (s: Snapshot, session: AnalysisSession) => {
    const when = s.createdAt ? new Date(s.createdAt).toLocaleString() : 'unknown date';
    setRules(s.settings.rules);
    setThresholds(s.settings.thresholds);
    setScreen({ kind: 'workspace', model: s.model, session, filter: s.settings.filter, origin: `Saved analysis from ${when}`, run: ++runs });
  };

  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <div className="flex h-dvh flex-col">
          <AppHeader onSystemCheck={() => setCheckOpen(true)} onAbout={openAbout} />
          {/* A new screen (or a new workspace) starts with a fresh boundary. */}
          <ErrorBoundary key={screen.kind === 'workspace' ? `w${screen.run}` : screen.kind} onReset={() => setScreen({ kind: 'home' })}>
          {screen.kind === 'home' && (
            <HomeView
              options={options}
              onOptionsChange={setOptions}
              onOpen={openFolder}
              onSnapshot={openSnapshot}
              emptyFolder={screen.empty}
              onAbout={openAbout}
            />
          )}
          {screen.kind === 'analyzing' && (
            <AnalyzingView
              source={screen.source}
              options={options}
              onCancel={() => setScreen({ kind: 'home' })}
              onEmpty={(folder) => setScreen({ kind: 'home', empty: folder ?? '' })}
              onOpen={openFolder}
              onDone={({ model, session }) =>
                setScreen({
                  kind: 'workspace',
                  model,
                  session,
                  filter: carryFilter,
                  source: screen.source,
                  origin: `Analyzed in ${model.stats.ms < 1000 ? `${model.stats.ms} ms` : `${(model.stats.ms / 1000).toFixed(1)} s`}`,
                  run: ++runs,
                })
              }
            />
          )}
          {screen.kind === 'workspace' && (
            <Workspace
              key={screen.run}
              model={screen.model}
              session={screen.session}
              initialFilter={screen.filter}
              rules={rules}
              onRulesChange={setRules}
              thresholds={thresholds}
              onThresholdsChange={setThresholds}
              origin={screen.origin}
              onRescan={
                screen.source?.origin === 'handle'
                  ? (filter) => {
                      setCarryFilter(filter);
                      setScreen({ kind: 'analyzing', source: screen.source! });
                    }
                  : undefined
              }
              onClose={() => setScreen({ kind: 'home' })}
              onAbout={openAbout}
            />
          )}
          </ErrorBoundary>
        </div>
        <SystemCheckDialog open={checkOpen} onOpenChange={setCheckOpen} />
        <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </ThemeProvider>
  );
}
