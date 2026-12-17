import { useState } from 'react';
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

type Screen =
  | { kind: 'home' }
  | { kind: 'analyzing'; source: ProjectSource }
  | { kind: 'workspace'; model: ProjectModel; filter: GraphFilter; origin: string; source?: ProjectSource; run: number };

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

  const openSnapshot = (s: Snapshot) => {
    const when = s.createdAt ? new Date(s.createdAt).toLocaleString() : 'unknown date';
    setRules(s.settings.rules);
    setThresholds(s.settings.thresholds);
    setScreen({ kind: 'workspace', model: s.model, filter: s.settings.filter, origin: `Saved analysis from ${when}`, run: ++runs });
  };

  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <div className="flex h-dvh flex-col">
          <AppHeader onSystemCheck={() => setCheckOpen(true)} onAbout={openAbout} />
          {screen.kind === 'home' && (
            <HomeView
              options={options}
              onOptionsChange={setOptions}
              onOpen={(source) => {
                setCarryFilter(DEFAULT_FILTER);
                setRules([]);
                setThresholds({});
                setScreen({ kind: 'analyzing', source });
              }}
              onSnapshot={openSnapshot}
              onAbout={openAbout}
            />
          )}
          {screen.kind === 'analyzing' && (
            <AnalyzingView
              source={screen.source}
              options={options}
              onCancel={() => setScreen({ kind: 'home' })}
              onDone={(model) =>
                setScreen({
                  kind: 'workspace',
                  model,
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
        </div>
        <SystemCheckDialog open={checkOpen} onOpenChange={setCheckOpen} />
        <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </ThemeProvider>
  );
}
