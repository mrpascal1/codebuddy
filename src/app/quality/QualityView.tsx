import { useMemo } from 'react';
import { ChevronRight, CircleDot, Gauge, LayoutDashboard, Loader2, SlidersHorizontal, SquareDashed, SunMedium, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ProjectModel } from '@/core/model';
import type { Thresholds } from '@/core/quality/levels';
import { hasQuality, type QualityReport, type RowLevels } from '@/core/quality/metrics';
import { ClassTable } from './ClassTable';
import { LevelLegend } from './LevelBadge';
import { Overview } from './Overview';
import { QualityMap } from './QualityMap';
import { buildHierarchy, colorByLabel, COLOR_BY_GROUPS, findNode, pathTo, type MapKind, type QualityColorBy, type QualitySection, type QualityState } from './qualityModel';

interface Props {
  model: ProjectModel;
  /** The metrics haven't arrived from the worker yet. */
  loading?: boolean;
  report: QualityReport;
  levels: Map<number, RowLevels>;
  thresholds: Thresholds;
  state: QualityState;
  onState: (s: QualityState) => void;
  selectedUnit?: number;
  onSelect: (unit: number) => void;
  onThresholds: () => void;
  modulePath: (id: string) => string;
}

/** Class quality: how much code sits at each level, the maps, and every class with its metrics. */
export function QualityView({ model, loading, report, levels, thresholds, state, onState, selectedUnit, onSelect, onThresholds, modulePath }: Props) {
  const tree = useMemo(() => buildHierarchy(model, report, levels, state.colorBy, modulePath), [model, report, levels, state.colorBy, modulePath]);
  const zoom = findNode(tree, state.root) ?? tree;

  if (!hasQuality(model)) {
    return (
      <div className="flex size-full items-center justify-center p-8" data-testid="quality-view">
        <div className="max-w-md space-y-2 text-center" data-testid="quality-empty">
          <Gauge className="mx-auto size-8 text-muted-foreground" />
          <h2 className="text-sm font-medium">No class metrics in this analysis</h2>
          <p className="text-sm text-muted-foreground">
            {model.code ? 'It was saved by an older CodeBuddy, before class metrics existed. Open the project folder again to measure its classes.' : 'This project has no Java or Kotlin code to measure.'}
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex size-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground" role="status" data-testid="quality-view" data-loading="true">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Measuring classes…
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="quality-view">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2">
        {/* These tabs switch the view below; there are no tab panels for them to point at. */}
        <Tabs value={state.section} onValueChange={(v) => onState({ ...state, section: v as QualitySection })}>
          <TabsList>
            <TabsTrigger aria-controls={undefined} value="overview" data-testid="quality-tab-overview">
              <LayoutDashboard /> Overview
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="map" data-testid="quality-tab-map">
              <SquareDashed /> Map
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="classes" data-testid="quality-tab-classes">
              <Table2 /> Classes
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {state.section !== 'overview' && (
          <Select value={state.colorBy} onValueChange={(v) => onState({ ...state, colorBy: v as QualityColorBy })}>
            <SelectTrigger size="sm" className="w-56" aria-label="Colour by" data-testid="quality-color-by">
              <span className="text-muted-foreground">Colour:</span>
              <SelectValue>{colorByLabel(state.colorBy)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {COLOR_BY_GROUPS.map((g) => (
                <SelectGroup key={g.label}>
                  <SelectLabel>{g.label}</SelectLabel>
                  {g.items.map((it) => (
                    <SelectItem key={it.value} value={it.value}>
                      {it.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button variant="outline" size="sm" className="ml-auto" onClick={onThresholds} data-testid="quality-thresholds">
          <SlidersHorizontal data-icon="inline-start" /> Thresholds
        </Button>
      </div>

      {state.section === 'map' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
            <ToggleGroup type="single" variant="outline" size="sm" value={state.map} onValueChange={(v) => v && onState({ ...state, map: v as MapKind })} aria-label="Map type">
              <ToggleGroupItem value="treemap" data-testid="quality-map-treemap">
                <SquareDashed /> Treemap
              </ToggleGroupItem>
              <ToggleGroupItem value="sunburst" data-testid="quality-map-sunburst">
                <SunMedium /> Sunburst
              </ToggleGroupItem>
              <ToggleGroupItem value="circles" data-testid="quality-map-circles">
                <CircleDot /> Circles
              </ToggleGroupItem>
            </ToggleGroup>
            <nav aria-label="Zoom path" className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-xs" data-testid="quality-breadcrumb">
              {pathTo(zoom).map((n, i, all) => (
                <span key={n.id} className="flex min-w-0 items-center gap-0.5">
                  {i > 0 && <ChevronRight className="size-3 shrink-0 text-muted-foreground" />}
                  {i === all.length - 1 ? (
                    <span className="truncate font-medium" aria-current="location">
                      {n.name}
                    </span>
                  ) : (
                    <button type="button" className="truncate text-muted-foreground hover:text-foreground hover:underline" onClick={() => onState({ ...state, root: n.id })}>
                      {n.name}
                    </button>
                  )}
                </span>
              ))}
            </nav>
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onState({ ...state, section: 'classes' })}>
              View as table
            </Button>
          </div>
          <div className="min-h-0 flex-1 px-4">
            <QualityMap
              kind={state.map}
              root={zoom}
              colorBy={state.colorBy}
              report={report}
              levels={levels}
              thresholds={thresholds}
              selectedUnit={selectedUnit}
              onSelect={onSelect}
              onZoom={(id) => onState({ ...state, root: id })}
            />
          </div>
          <div className="shrink-0 px-4 py-2">
            <LevelLegend title={`Colour: ${colorByLabel(state.colorBy)} · size: lines of code`} />
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-3 p-4">
            {report.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="quality-none">
                No classes under the current filters. Change the scope in the filter menu to measure test code too.
              </p>
            ) : state.section === 'overview' ? (
              <Overview report={report} levels={levels} selectedUnit={selectedUnit} onSelect={onSelect} modulePath={modulePath} />
            ) : (
              <>
                <LevelLegend title="Levels" />
                <ClassTable
                  report={report}
                  levels={levels}
                  modulePath={modulePath}
                  selectedUnit={selectedUnit}
                  onSelect={onSelect}
                  problematicOnly={state.problematicOnly}
                  onProblematicOnly={(problematicOnly) => onState({ ...state, problematicOnly })}
                />
              </>
            )}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
