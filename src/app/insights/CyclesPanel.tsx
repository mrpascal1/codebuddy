import { useEffect, useState } from 'react';
import { ChevronRight, CircleCheck, Repeat2, Waypoints } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { cycleNodeLabel } from '@/core/analysis/insights';
import type { Cycle, CycleLevel, CycleReport } from '@/core/analysis/cycles';
import type { ProjectModel } from '@/core/model';
import { EvidenceLine } from '@/app/workspace/parts';

const NOUN: Record<CycleLevel, [string, string]> = { module: ['module', 'modules'], package: ['package', 'packages'], class: ['class', 'classes'] };
const KEY: Record<CycleLevel, keyof CycleReport> = { module: 'modules', package: 'packages', class: 'classes' };
const EXPLAIN: Record<CycleLevel, string> = {
  module: 'Production dependencies only: test dependencies that point back at the code they test are normal and left out. Gradle refuses to build a real module cycle.',
  package: 'Packages of production code (per module) that reach each other through class references. Listed in Problems as warnings.',
  class: 'Production classes that reach each other through references. Shown here only, not in Problems: small class cycles are common and often fine.',
};
/** Arrows listed per cycle before "show all". */
const EDGE_PAGE = 60;
/** Cycles listed at once; more on request, so a project with hundreds of cycles stays responsive. */
const CYCLE_PAGE = 50;

interface Props {
  model: ProjectModel;
  cycles: CycleReport;
  level: CycleLevel;
  onLevel: (l: CycleLevel) => void;
  /** Draw this cycle on its graph. */
  onShow: (cycle: Cycle) => void;
  /** Select a member (module, package or class node id). */
  onNode: (level: CycleLevel, id: string) => void;
}

export function CyclesPanel({ model, cycles, level, onLevel, onShow, onNode }: Props) {
  const list = cycles[KEY[level]];
  const [one, many] = NOUN[level];
  const [limit, setLimit] = useState(CYCLE_PAGE);
  useEffect(() => setLimit(CYCLE_PAGE), [level, cycles]);
  return (
    <div className="space-y-4" data-testid="cycles-panel">
      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup type="single" variant="outline" size="sm" value={level} onValueChange={(v) => v && onLevel(v as CycleLevel)} aria-label="Cycle level" data-testid="cycle-level">
          {(['module', 'package', 'class'] as CycleLevel[]).map((l) => (
            <ToggleGroupItem key={l} value={l} data-testid={`cycle-level-${l}`}>
              {NOUN[l][1].charAt(0).toUpperCase() + NOUN[l][1].slice(1)} <span className="font-mono tabular-nums">{cycles[KEY[l]].length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="min-w-60 flex-1 text-xs text-muted-foreground">{EXPLAIN[level]}</p>
      </div>
      {list.length === 0 ? (
        <Empty className="border" data-testid="cycles-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheck />
            </EmptyMedia>
            <EmptyTitle>No {one} cycles</EmptyTitle>
            <EmptyDescription>Every {one} can be built and understood before the ones that depend on it.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ul className="space-y-3" data-testid="cycle-list">
            {list.slice(0, limit).map((c, i) => (
              <CycleCard key={`${level}:${c.nodes[0]}:${i}`} model={model} cycle={c} noun={c.nodes.length === 1 ? one : many} onShow={onShow} onNode={onNode} />
            ))}
          </ul>
          {list.length > limit && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + CYCLE_PAGE)} data-testid="more-cycles">
                Show {Math.min(CYCLE_PAGE, list.length - limit)} more of {list.length - limit}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CycleCard({ model, cycle, noun, onShow, onNode }: { model: ProjectModel; cycle: Cycle; noun: string; onShow: (c: Cycle) => void; onNode: Props['onNode'] }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const label = (id: string) => cycleNodeLabel(model, cycle, id);
  const edges = [...cycle.edges].sort((a, b) => a.count - b.count || label(a.from).localeCompare(label(b.from)));
  const extra = cycle.nodes.length - (cycle.example.length - 1);
  const inferred = cycle.edges.some((e) => e.inferred);
  return (
    <li className="rounded-lg border bg-card p-4" data-testid="cycle">
      <div className="flex flex-wrap items-start gap-3">
        <Repeat2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">
              {cycle.nodes.length} {noun}
            </span>
            <Badge variant="secondary" className="font-mono tabular-nums">
              {cycle.edges.length} arrows
            </Badge>
            {inferred && (
              <Badge variant="outline" title="Some arrows are conditional dependencies or ambiguous class matches">
                Partly inferred
              </Badge>
            )}
          </div>
          <ol className="flex flex-wrap items-center gap-1 font-mono text-xs" aria-label="Shortest loop">
            {cycle.example.map((id, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && <span className="text-muted-foreground">→</span>}
                <button type="button" className="rounded border bg-muted/40 px-1.5 py-0.5 hover:bg-muted" onClick={() => onNode(cycle.level, id)}>
                  {label(id)}
                </button>
              </li>
            ))}
            {extra > 0 && <li className="text-muted-foreground">and {extra} more in the cycle</li>}
          </ol>
          {cycle.weakest.length > 0 && cycle.level !== 'module' && (
            <p className="text-xs text-muted-foreground">
              Cheapest to break: {cycle.weakest.slice(0, 3).map((e) => `${label(e.from)} → ${label(e.to)} (${e.count} reference${e.count === 1 ? '' : 's'})`).join(', ')}
            </p>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={() => onShow(cycle)} data-testid="show-cycle">
          <Waypoints /> Show on graph
        </Button>
      </div>
      <Collapsible open={open} onOpenChange={setOpen} className="mt-3">
        <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          Every arrow in this cycle, fewest references first
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="mt-2 divide-y rounded-md border" data-testid="cycle-edges">
            {(all ? edges : edges.slice(0, EDGE_PAGE)).map((e) => (
              <li key={`${e.from}>${e.to}`} className="space-y-1.5 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span>{label(e.from)}</span>
                  <span className="text-muted-foreground">→</span>
                  <span>{label(e.to)}</span>
                  <span className="ml-auto text-muted-foreground tabular-nums">
                    {e.count} {cycle.level === 'module' ? `declaration${e.count === 1 ? '' : 's'}` : `reference${e.count === 1 ? '' : 's'}`}
                  </span>
                </div>
                {e.file && <EvidenceLine ev={{ file: e.file, line: e.line ?? 1, text: e.text ?? '' }} />}
              </li>
            ))}
          </ul>
          {!all && edges.length > EDGE_PAGE && (
            <Button variant="ghost" size="sm" className="mt-1" onClick={() => setAll(true)}>
              Show all {edges.length} arrows
            </Button>
          )}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
