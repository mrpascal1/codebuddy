import { useMemo, useState } from 'react';
import { ArrowUpRight, CircleAlert, CircleCheck, CircleX, Info, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CATEGORY_LABEL, CATEGORY_ORDER, problemCategory, type ProblemCategory } from '@/core/analysis/insights';
import type { Diagnostic, DiagnosticLink, Severity } from '@/core/model';
import { EvidenceLine } from './parts';

const ICON: Record<Severity, typeof Info> = { error: CircleX, warning: CircleAlert, info: Info };
const LABEL: Record<Severity, string> = { error: 'Errors', warning: 'Warnings', info: 'Notes' };
const ORDER: Severity[] = ['error', 'warning', 'info'];
/** Rows drawn at once; more on request, so very large projects stay responsive. */
const PAGE = 100;

interface Props {
  problems: Diagnostic[];
  /** Quality and rule checks haven't arrived from the worker yet. */
  loading?: boolean;
  onSelectModule: (id: string) => void;
  onLink: (link: DiagnosticLink) => void;
}

export function ProblemsView({ problems, loading, onSelectModule, onLink }: Props) {
  const counts = useMemo(() => {
    const c: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
    for (const d of problems) c[d.severity]++;
    return c;
  }, [problems]);
  const byCategory = useMemo(() => {
    const c = new Map<ProblemCategory, number>();
    for (const d of problems) c.set(problemCategory(d), (c.get(problemCategory(d)) ?? 0) + 1);
    return c;
  }, [problems]);
  const [shown, setShown] = useState<Severity[]>(ORDER);
  const [categories, setCategories] = useState<ProblemCategory[]>(CATEGORY_ORDER);
  const [limit, setLimit] = useState(PAGE);
  const items = useMemo(
    () =>
      problems
        .filter((d) => shown.includes(d.severity) && categories.includes(problemCategory(d)))
        .map((d, i) => ({ d, i }))
        .sort((a, b) => ORDER.indexOf(a.d.severity) - ORDER.indexOf(b.d.severity) || CATEGORY_ORDER.indexOf(problemCategory(a.d)) - CATEGORY_ORDER.indexOf(problemCategory(b.d)) || a.i - b.i)
        .map((x) => x.d),
    [problems, shown, categories],
  );

  if (problems.length === 0 && loading) {
    return (
      <div className="flex size-full items-center justify-center gap-2 p-8 text-sm text-muted-foreground" role="status" data-testid="problems-view" data-loading="true">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Checking class quality and rules…
      </div>
    );
  }
  if (problems.length === 0) {
    return (
      <Empty className="h-full" data-testid="problems-view">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleCheck />
          </EmptyMedia>
          <EmptyTitle>No problems found</EmptyTitle>
          <EmptyDescription>Build scripts, code, cycles, dependency injection and your architecture rules all check out.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="problems-view">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
        <ToggleGroup type="multiple" variant="outline" size="sm" value={shown} onValueChange={(v) => setShown(v as Severity[])} aria-label="Show by severity">
          {ORDER.map((s) => {
            const Icon = ICON[s];
            return (
              <ToggleGroupItem key={s} value={s}>
                <Icon /> {LABEL[s]} <span className="font-mono tabular-nums">{counts[s]}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          value={categories}
          onValueChange={(v) => setCategories(v as ProblemCategory[])}
          aria-label="Show by kind"
          data-testid="problem-categories"
        >
          {CATEGORY_ORDER.filter((c) => byCategory.has(c)).map((c) => (
            <ToggleGroupItem key={c} value={c} data-testid={`problem-category-${c}`}>
              {CATEGORY_LABEL[c]} <span className="font-mono tabular-nums">{byCategory.get(c)}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ul className="divide-y" data-testid="problem-list">
          {items.slice(0, limit).map((d, i) => (
            <ProblemRow key={i} d={d} onSelectModule={onSelectModule} onLink={onLink} />
          ))}
        </ul>
        {items.length > limit && (
          <div className="flex justify-center p-3">
            <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
              Show {Math.min(PAGE, items.length - limit)} more of {items.length - limit}
            </Button>
          </div>
        )}
        {items.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches the selected kinds.</p>}
      </ScrollArea>
    </div>
  );
}

export function ProblemRow({ d, onSelectModule, onLink, compact }: { d: Diagnostic; onSelectModule: (id: string) => void; onLink: (link: DiagnosticLink) => void; compact?: boolean }) {
  const Icon = ICON[d.severity];
  const tone = d.severity === 'error' ? 'text-destructive' : d.severity === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground';
  // Module links are shown as the "Affects" badges already.
  const links = (d.links ?? []).filter((l) => l.view !== 'module');
  return (
    <li className={compact ? 'flex gap-3 py-3' : 'flex gap-3 px-4 py-3'} data-testid="problem" data-code={d.code}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-label={d.severity} />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm">{d.message}</p>
        {d.evidence && <EvidenceLine ev={d.evidence} />}
        {links.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">{links[0]!.view === 'di' ? 'In the DI graph' : links[0]!.view === 'quality' ? 'In Quality' : 'In the code graph'}</span>
            {links.map((l) => (
              <Button key={`${l.view}:${l.id}`} variant="outline" size="xs" className="h-6 max-w-64 font-mono text-[11px]" onClick={() => onLink(l)} data-testid="problem-link">
                <span className="truncate">{l.label}</span>
                <ArrowUpRight className="size-3" />
              </Button>
            ))}
          </div>
        )}
        {d.modules?.length ? (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">Affects</span>
            {d.modules.slice(0, 12).map((m) => (
              <Badge key={m} variant="outline" asChild>
                <button type="button" className="font-mono" onClick={() => onSelectModule(m)}>
                  {m}
                </button>
              </Badge>
            ))}
            {d.modules.length > 12 && <span className="text-xs text-muted-foreground">and {d.modules.length - 12} more</span>}
          </div>
        ) : null}
      </div>
    </li>
  );
}
