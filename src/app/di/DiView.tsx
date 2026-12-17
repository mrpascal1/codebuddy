import { useMemo, useState } from 'react';
import { Boxes, ChevronDown, Layers, Syringe, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import type { ContainerKind } from '@/core/di/model';
import { DI_NODE_CAP, diGroupOfNode, diIndex, type BindingCategory, type DiGraphView, type DiLevel, type DiScope } from '@/core/graph/diGraph';
import type { ProjectModel } from '@/core/model';
import { GraphCanvas, type DrawGraph } from '@/app/graph/GraphCanvas';
import { highlightColors } from '@/app/graph/palette';
import { useTheme } from '@/app/theme/ThemeProvider';
import type { Selection } from '@/app/workspace/Inspector';
import { CATEGORY_LABEL, CATEGORY_ORDER, CONTAINER_LABEL, CONTAINER_ORDER, diColor } from './diStyle';

export const DI_LEVEL_LABEL: Record<DiLevel, string> = { containers: 'Containers', bindings: 'Bindings' };
const LEVEL_NOUN: Record<DiLevel, string> = { containers: 'containers', bindings: 'bindings' };
const LEVEL_ICON = { containers: Boxes, bindings: Syringe };

interface Props {
  model: ProjectModel;
  view: DiGraphView;
  level: DiLevel;
  counts: Record<DiLevel, number>;
  onLevel: (l: DiLevel) => void;
  scope?: DiScope;
  onScope: (s: DiScope | undefined) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onFocus: (id: string) => void;
  children?: React.ReactNode;
}

/** The DI tab: components and modules, or the bindings inside them and what each needs. */
export function DiView({ model, view, level, counts, onLevel, scope, onScope, selection, onSelect, onFocus, children }: Props) {
  const idx = diIndex(model);
  const graph = useMemo<DrawGraph>(
    () => ({
      groups: view.groups.map((g) => ({ id: g.id, label: g.label, parent: g.parent, colorKey: g.kind === 'missing' ? 'missing' : g.kind === 'builtin' || g.kind === 'framework' || g.kind === 'unscoped' ? undefined : g.kind })),
      nodes: view.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        colorKey: n.category,
        parent: diGroupOfNode(level, n, view),
        abstract: n.category === 'site' || n.category === 'missing',
        muted: n.category === 'builtin' || n.category === 'unscoped',
      })),
      edges: view.links.map((l) => ({
        id: l.id,
        source: l.from,
        target: l.to,
        weight: l.needs.length >= 20 ? 2 : l.needs.length >= 5 ? 1.5 : 1,
        inherits: l.kinds.includes('installed-in') || l.kinds.includes('child-of'),
        inferred: l.inferred,
        dash: l.to.startsWith('m:') || l.to.startsWith('n:') ? 'dashed' : l.kinds.includes('needs') ? 'solid' : 'dotted',
      })),
    }),
    [view, level],
  );

  const scopeLabel = scope ? (idx?.container.get(scope.container)?.name ?? scope.container) : '';

  let body: React.ReactNode;
  if (!model.di) {
    body = (
      <Centered title="No dependency-injection analysis in this file" testId="di-missing">
        This saved analysis was made before CodeBuddy read dependency injection. Open the project folder again to see its Dagger, Hilt and Koin graph.
      </Centered>
    );
  } else if (!model.di.bindings.length && !model.di.containers.length) {
    body = (
      <Centered title="No dependency injection found" testId="di-none">
        No Dagger, Hilt or Koin components, modules, injected constructors or lookups were found in the Java and Kotlin code.
      </Centered>
    );
  } else if (view.tooLarge) {
    body = (
      <Centered title={`${view.tooLarge.toLocaleString()} ${LEVEL_NOUN[level]} are too many to draw at once`} testId="di-too-large">
        Pick a component or module on the left, or search (⌘K) and focus on a binding. Up to {DI_NODE_CAP.toLocaleString()} are drawn at a time.
      </Centered>
    );
  } else if (view.nodes.length === 0) {
    body = <Centered title="Nothing to show">No dependency injection matches the current filters{scope ? ' in this container' : ''}.</Centered>;
  } else {
    body = (
      <GraphCanvas
        graph={graph}
        colorOf={diColor}
        selection={selection?.type === 'di' ? { kind: 'node', id: selection.id } : selection?.type === 'di-link' ? { kind: 'edge', id: selection.id } : null}
        onSelectNode={(id) => onSelect({ type: 'di', id })}
        onSelectEdge={(id) => onSelect({ type: 'di-link', id })}
        onClear={() => onSelect(null)}
        onFocus={onFocus}
        testId="di-graph"
        ariaLabel={`Dependency-injection graph with ${view.nodes.length} ${LEVEL_NOUN[level]} and ${view.links.length} links`}
        noun={LEVEL_NOUN[level]}
        groupLabel={{ on: level === 'bindings' ? 'Group by component and module' : 'Group by framework', off: 'Ungroup' }}
      />
    );
  }

  return (
    <div className="flex size-full flex-col" data-testid="di-view" data-level={level}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <ToggleGroup type="single" size="sm" variant="outline" value={level} onValueChange={(v) => v && onLevel(v as DiLevel)} aria-label="DI level" data-testid="di-level">
          {(['containers', 'bindings'] as DiLevel[]).map((l) => {
            const Icon = LEVEL_ICON[l];
            return (
              <ToggleGroupItem key={l} value={l} aria-label={`${DI_LEVEL_LABEL[l]} (${counts[l]})`} className="gap-1.5 px-2.5" data-testid={`di-level-${l}`}>
                <Icon /> {DI_LEVEL_LABEL[l]}
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{counts[l].toLocaleString()}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {scope && (
          <Badge variant="secondary" className="h-7 max-w-[50%] gap-1 pr-1 pl-2 font-mono font-normal" data-testid="di-scope">
            <Layers className="size-3" />
            <span className="truncate" title={scopeLabel}>
              {scopeLabel}
            </span>
            <Button variant="ghost" size="icon-xs" className="size-5" aria-label="Show everything" onClick={() => onScope(undefined)}>
              <X />
            </Button>
          </Badge>
        )}
        {model.di && model.di.frameworks.length > 0 && (
          <span className="ml-auto truncate text-xs text-muted-foreground" data-testid="di-frameworks">
            {model.di.frameworks.map((f) => (f === 'dagger' ? 'Dagger / Hilt' : 'Koin')).join(' · ')}
          </span>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {body}
        {children}
        {view.nodes.length > 0 && <DiLegend view={view} level={level} />}
      </div>
    </div>
  );
}

function Centered({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="flex size-full items-center justify-center p-8" data-testid={testId}>
      <Empty className="max-w-md border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Syringe />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{children}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

/** Names the colours, shapes and line styles on screen, so colour never carries meaning alone. */
function DiLegend({ view, level }: { view: DiGraphView; level: DiLevel }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const hl = highlightColors(theme);
  const present = new Set(view.nodes.map((n) => n.category));
  const items: { key: string; label: string; dashed?: boolean; muted?: boolean }[] = [];
  if (level === 'containers') {
    const kinds: ContainerKind[] = [...CONTAINER_ORDER, 'component', 'subcomponent', 'unscoped'];
    for (const k of kinds) if (present.has(k)) items.push({ key: k, label: CONTAINER_LABEL[k], muted: k === 'unscoped' });
  } else {
    const cats: BindingCategory[] = [...CATEGORY_ORDER, 'missing', 'builtin'];
    for (const c of cats) if (present.has(c)) items.push({ key: c, label: CATEGORY_LABEL[c], dashed: c === 'site' || c === 'missing', muted: c === 'builtin' });
  }
  const kinds = new Set(view.links.flatMap((l) => l.kinds));
  return (
    <div className="absolute bottom-3 left-3 max-w-[18rem] rounded-lg border bg-card/95 text-xs shadow-sm backdrop-blur" data-testid="legend">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 font-medium">
        Legend
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="space-y-3 border-t px-3 py-2.5">
          <ul className="space-y-1">
            {items.map((i) => {
              const color = i.muted ? diColor('unscoped', theme) : diColor(i.key, theme);
              return (
                <li key={i.key} className="flex items-center gap-2">
                  <span
                    className={cn('inline-block h-3 w-5 shrink-0 rounded-[4px] border-[1.5px]', (i.dashed || i.muted) && 'border-dashed')}
                    style={{ borderColor: color, background: i.muted ? 'transparent' : `color-mix(in srgb, ${color} 14%, transparent)` }}
                  />
                  <span className={cn(i.dashed && 'italic')}>{i.label}</span>
                </li>
              );
            })}
          </ul>
          <ul className="space-y-1">
            {kinds.has('needs') && <LineItem label="Needs (arrow points at the provider)" />}
            {(kinds.has('installed-in') || kinds.has('child-of')) && <LineItem label="Installed in / child of" dash="1 3" hollow />}
            {(kinds.has('includes') || kinds.has('loads') || kinds.has('depends-on') || kinds.has('replaces')) && <LineItem label="Includes, loads, depends on, replaces" dash="1 3" />}
            {level === 'bindings' && <LineItem label="To a missing or built-in type" dash="5 4" />}
            <LineItem label="Several providers matched (inferred)" dash="1.5 4" faded />
            <LineItem label="Selected: needs" color={hl.out} width={2.5} />
            <LineItem label="Selected: needed by" color={hl.in} width={2.5} />
          </ul>
        </div>
      )}
    </div>
  );
}

function LineItem({ label, width = 1.5, dash, color, faded, hollow }: { label: string; width?: number; dash?: string; color?: string; faded?: boolean; hollow?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <svg width="22" height="10" aria-hidden="true" className={cn('shrink-0 text-muted-foreground', faded && 'opacity-60')}>
        <line x1="1" y1="5" x2={hollow ? 14 : 17} y2="5" stroke={color ?? 'currentColor'} strokeWidth={width} strokeDasharray={dash} />
        <path d={hollow ? 'M14 1.5 L21 5 L14 8.5 Z' : 'M16 2 L21 5 L16 8 Z'} fill={hollow ? 'none' : (color ?? 'currentColor')} stroke={color ?? 'currentColor'} strokeWidth="1.2" />
      </svg>
      {label}
    </li>
  );
}
