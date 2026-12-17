import { useMemo, useState } from 'react';
import { ChevronDown, FileCode2, Layers, Package, Shapes, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { CODE_NODE_CAP, codeIndex, groupOfNode, shortPackage, type CodeGraphView, type CodeLevel, type CodeScope } from '@/core/graph/codeGraph';
import type { ModuleKind, ProjectModel } from '@/core/model';
import { GraphCanvas, type DrawGraph } from '@/app/graph/GraphCanvas';
import { KIND_LABEL, KIND_ORDER, highlightColors, kindColor } from '@/app/graph/palette';
import { useTheme } from '@/app/theme/ThemeProvider';
import type { Selection } from '@/app/workspace/Inspector';

export const LEVEL_LABEL: Record<CodeLevel, string> = { package: 'Packages', file: 'Files', class: 'Classes' };
const LEVEL_NOUN: Record<CodeLevel, string> = { package: 'packages', file: 'files', class: 'classes' };
const LEVEL_ICON = { package: Package, file: FileCode2, class: Shapes };

interface Props {
  model: ProjectModel;
  view: CodeGraphView;
  level: CodeLevel;
  counts: Record<CodeLevel, number>;
  onLevel: (l: CodeLevel) => void;
  scope?: CodeScope;
  onScope: (s: CodeScope | undefined) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onFocus: (id: string) => void;
  /** Drawn over the canvas (the focus bar). */
  children?: React.ReactNode;
  /** Link ids that form a cycle. */
  marked?: ReadonlySet<string>;
}

const codeColor = (key: string, theme: 'light' | 'dark') => kindColor(key as ModuleKind, theme);

/** The Code tab: packages, files or classes, linked by the references between them. */
export function CodeView({ model, view, level, counts, onLevel, scope, onScope, selection, onSelect, onFocus, children, marked }: Props) {
  const idx = codeIndex(model);
  const graph = useMemo<DrawGraph>(() => {
    if (!idx) return { nodes: [], edges: [], groups: [] };
    return {
      groups: view.groups.map((g) => ({ id: g.id, label: g.label, parent: g.parent, colorKey: g.moduleKind })),
      nodes: view.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        colorKey: n.type === 'external' ? 'external' : (idx.moduleKind.get(n.module) ?? 'unknown'),
        parent: groupOfNode(level, n),
        abstract: n.kind === 'interface' || n.kind === 'annotation',
        muted: n.type === 'external',
      })),
      edges: view.links.map((l) => ({
        id: l.id,
        source: l.from,
        target: l.to,
        weight: l.count >= 50 ? 2 : l.count >= 10 ? 1.5 : 1,
        inherits: l.kinds.includes('extends') || l.kinds.includes('implements'),
        inferred: l.inferred,
        dash: l.to.startsWith('x:') ? 'dashed' : 'solid',
      })),
    };
  }, [view, level, idx]);

  const scopeLabel = scope ? `${idx?.modulePath.get(scope.module) ?? scope.module}${scope.package !== undefined && idx ? ` › ${shortPackage(idx, scope.package)}` : ''}` : '';

  let body: React.ReactNode;
  if (!model.code) {
    body = (
      <Centered title="No code analysis in this file" testId="code-missing">
        This saved analysis was made before CodeBuddy read Java and Kotlin code. Open the project folder again to see its classes.
      </Centered>
    );
  } else if (model.code.files.length === 0) {
    body = <Centered title="No Java or Kotlin files">The folder has build scripts but no .java or .kt sources outside build output.</Centered>;
  } else if (view.tooLarge) {
    body = (
      <Centered title={`${view.tooLarge.toLocaleString()} ${LEVEL_NOUN[level]} are too many to draw at once`} testId="code-too-large">
        Pick a module or package on the left, or search for a class (⌘K) and focus on it. Up to {CODE_NODE_CAP.toLocaleString()} {LEVEL_NOUN[level]} are drawn at a time.
      </Centered>
    );
  } else if (view.nodes.length === 0) {
    body = <Centered title="Nothing to show">No code matches the current filters{scope ? ' in this scope' : ''}.</Centered>;
  } else {
    body = (
      <GraphCanvas
        graph={graph}
        colorOf={codeColor}
        selection={selection?.type === 'code' ? { kind: 'node', id: selection.id } : selection?.type === 'code-link' ? { kind: 'edge', id: selection.id } : null}
        onSelectNode={(id) => onSelect({ type: 'code', id })}
        onSelectEdge={(id) => onSelect({ type: 'code-link', id })}
        onClear={() => onSelect(null)}
        onFocus={onFocus}
        testId="code-graph"
        ariaLabel={`Code graph with ${view.nodes.length} ${LEVEL_NOUN[level]} and ${view.links.length} links`}
        noun={LEVEL_NOUN[level]}
        groupLabel={{ on: 'Group by module and package', off: 'Ungroup' }}
        marked={marked}
      />
    );
  }

  return (
    <div className="flex size-full flex-col" data-testid="code-view" data-level={level}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={level}
          onValueChange={(v) => v && onLevel(v as CodeLevel)}
          aria-label="Code level"
          data-testid="code-level"
        >
          {(['package', 'file', 'class'] as CodeLevel[]).map((l) => {
            const Icon = LEVEL_ICON[l];
            return (
              <ToggleGroupItem key={l} value={l} aria-label={`${LEVEL_LABEL[l]} (${counts[l]})`} className="gap-1.5 px-2.5" data-testid={`level-${l}`}>
                <Icon /> {LEVEL_LABEL[l]}
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">{counts[l].toLocaleString()}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {scope && (
          <Badge variant="secondary" className="h-7 max-w-[50%] gap-1 pr-1 pl-2 font-mono font-normal" data-testid="code-scope">
            <Layers className="size-3" />
            <span className="truncate" title={scopeLabel}>
              {scopeLabel}
            </span>
            <Button variant="ghost" size="icon-xs" className="size-5" aria-label="Show everything" onClick={() => onScope(undefined)}>
              <X />
            </Button>
          </Badge>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {body}
        {children}
        {view.nodes.length > 0 && <CodeLegend view={view} model={model} cycles={!!marked && view.links.some((l) => marked.has(l.id))} />}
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
            <Shapes />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{children}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

/** Names the module kinds on screen, node shapes and line styles, so colour never carries meaning alone. */
function CodeLegend({ view, model, cycles }: { view: CodeGraphView; model: ProjectModel; cycles: boolean }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const kindOf = new Map(model.modules.map((m) => [m.id, m.kind]));
  const present = new Set(view.nodes.filter((n) => n.type !== 'external').map((n) => kindOf.get(n.module)));
  const kinds = ([...KIND_ORDER, 'root', 'unknown'] as ModuleKind[]).filter((k) => present.has(k));
  const hasExternal = view.nodes.some((n) => n.type === 'external');
  const hl = highlightColors(theme);
  const gray = kindColor('unknown', theme);
  return (
    <div className="absolute bottom-3 left-3 max-w-[17rem] rounded-lg border bg-card/95 text-xs shadow-sm backdrop-blur" data-testid="legend">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 font-medium">
        Legend
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="space-y-3 border-t px-3 py-2.5">
          <div>
            <p className="mb-1 text-muted-foreground">Colour: kind of the module it is in</p>
            <ul className="space-y-1">
              {kinds.map((k) => (
                <li key={k} className="flex items-center gap-2">
                  <Swatch color={kindColor(k, theme)} />
                  {KIND_LABEL[k]}
                </li>
              ))}
              {hasExternal && (
                <li className="flex items-center gap-2">
                  <Swatch color={gray} dashed /> Outside the project
                </li>
              )}
            </ul>
          </div>
          <ul className="space-y-1">
            <li className="flex items-center gap-2">
              <Swatch color={gray} />
              Class, object, enum, file of functions
            </li>
            <li className="flex items-center gap-2">
              <Swatch color={gray} dashed />
              <span className="italic">Interface or annotation</span>
            </li>
          </ul>
          <ul className="space-y-1">
            <LineItem label="Uses" />
            <LineItem label="Extends or implements" hollow />
            <LineItem label="Matched more than one class (inferred)" dash="1.5 4" faded />
            {cycles && <LineItem label="Part of a cycle (production code)" color="var(--destructive)" width={2} />}
            <LineItem label="Selected: depends on" color={hl.out} width={2.5} />
            <LineItem label="Selected: used by" color={hl.in} width={2.5} />
          </ul>
        </div>
      )}
    </div>
  );
}

function Swatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return <span className={cn('inline-block h-3 w-5 shrink-0 rounded-[4px] border-[1.5px]', dashed && 'border-dashed')} style={{ borderColor: color, background: `color-mix(in srgb, ${color} 14%, transparent)` }} />;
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
