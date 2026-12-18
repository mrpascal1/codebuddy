import { ChartColumn, Repeat2, Ruler } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Cycle, CycleLevel } from '@/core/analysis/cycles';
import type { Insights } from '@/core/analysis/insights';
import type { ArchRule, RuleResult } from '@/core/analysis/rules';
import type { DiagnosticLink, ProjectModel } from '@/core/model';
import { CyclesPanel } from './CyclesPanel';
import { MetricsPanel, type MetricsLevel } from './MetricsPanel';
import { RulesPanel } from './RulesPanel';

export type InsightsSection = 'cycles' | 'metrics' | 'rules';

export interface InsightsState {
  section: InsightsSection;
  cycleLevel: CycleLevel;
  metricsLevel: MetricsLevel;
}

interface Props {
  model: ProjectModel;
  insights: Insights;
  rules: ArchRule[];
  results: RuleResult[];
  state: InsightsState;
  onState: (s: InsightsState) => void;
  onRulesChange: (rules: ArchRule[]) => void;
  selectedId?: string;
  /** Select without leaving Insights (the inspector shows it). */
  onSelectModule: (id: string) => void;
  onSelectCode: (id: string) => void;
  /** Leave for a graph. */
  onShowCycle: (cycle: Cycle) => void;
  onLink: (link: DiagnosticLink) => void;
  onShowProblems: () => void;
}

/** Cycles, metrics and architecture rules. */
export function InsightsView({ model, insights, rules, results, state, onState, onRulesChange, selectedId, onSelectModule, onSelectCode, onShowCycle, onLink, onShowProblems }: Props) {
  const cycleCount = insights.cycles.modules.length + insights.cycles.packages.length;
  const breaks = results.reduce((n, r) => n + r.violations.length, 0);
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="insights-view">
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
        {/* These tabs switch the view below; there are no tab panels for them to point at. */}
        <Tabs value={state.section} onValueChange={(v) => onState({ ...state, section: v as InsightsSection })}>
          <TabsList>
            <TabsTrigger aria-controls={undefined} value="cycles" data-testid="insights-cycles">
              <Repeat2 /> Cycles
              {cycleCount > 0 && (
                <Badge variant="secondary" className="ml-0.5 h-4 px-1 font-mono text-[10px]">
                  {cycleCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="metrics" data-testid="insights-metrics">
              <ChartColumn /> Metrics
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="rules" data-testid="insights-rules">
              <Ruler /> Rules
              {breaks > 0 && (
                <Badge variant="secondary" className="ml-0.5 h-4 px-1 font-mono text-[10px]">
                  {breaks}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="ml-auto hidden text-xs text-muted-foreground xl:block">Production code only, unless a rule says otherwise.</p>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-4">
          {state.section === 'cycles' && (
            <CyclesPanel
              model={model}
              cycles={insights.cycles}
              level={state.cycleLevel}
              onLevel={(cycleLevel) => onState({ ...state, cycleLevel })}
              onShow={onShowCycle}
              onNode={(level, id) => (level === 'module' ? onSelectModule(id) : onSelectCode(id))}
            />
          )}
          {state.section === 'metrics' && (
            <MetricsPanel
              model={model}
              metrics={insights.metrics}
              level={state.metricsLevel}
              onLevel={(metricsLevel) => onState({ ...state, metricsLevel })}
              selectedId={selectedId}
              onModule={onSelectModule}
              onPackage={onSelectCode}
            />
          )}
          {state.section === 'rules' && (
            <RulesPanel model={model} rules={rules} results={results} onChange={onRulesChange} onSelectModule={onSelectModule} onLink={onLink} onShowProblems={onShowProblems} />
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
