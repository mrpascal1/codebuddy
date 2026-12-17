import { useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, CircleX, Info } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { Diagnostic, ProjectModel, Severity } from '@/core/model';
import { EvidenceLine } from './parts';

const ICON: Record<Severity, typeof Info> = { error: CircleX, warning: CircleAlert, info: Info };
const LABEL: Record<Severity, string> = { error: 'Errors', warning: 'Warnings', info: 'Notes' };
const ORDER: Severity[] = ['error', 'warning', 'info'];

export function ProblemsView({ model, onSelectModule }: { model: ProjectModel; onSelectModule: (id: string) => void }) {
  const counts = useMemo(() => {
    const c: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
    for (const d of model.diagnostics) c[d.severity]++;
    return c;
  }, [model]);
  const [shown, setShown] = useState<Severity[]>(ORDER);
  const items = model.diagnostics.filter((d) => shown.includes(d.severity)).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));

  if (model.diagnostics.length === 0) {
    return (
      <Empty className="h-full" data-testid="problems-view">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleCheck />
          </EmptyMedia>
          <EmptyTitle>No problems found</EmptyTitle>
          <EmptyDescription>Every build script, catalog alias and project reference was read statically.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="problems-view">
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
        <ToggleGroup type="multiple" variant="outline" size="sm" value={shown} onValueChange={(v) => setShown(v as Severity[])} aria-label="Show by severity">
          {ORDER.map((s) => {
            const Icon = ICON[s];
            return (
              <ToggleGroupItem key={s} value={s} aria-label={LABEL[s]}>
                <Icon /> {LABEL[s]} <span className="font-mono tabular-nums">{counts[s]}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <p className="ml-auto hidden text-xs text-muted-foreground lg:block">Where the code and the build files disagree, and where reading build files without running Gradle was not enough.</p>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ul className="divide-y">
          {items.map((d, i) => (
            <ProblemRow key={i} d={d} onSelectModule={onSelectModule} />
          ))}
        </ul>
      </ScrollArea>
    </div>
  );
}

function ProblemRow({ d, onSelectModule }: { d: Diagnostic; onSelectModule: (id: string) => void }) {
  const Icon = ICON[d.severity];
  const tone = d.severity === 'error' ? 'text-destructive' : d.severity === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground';
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-label={d.severity} />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm">{d.message}</p>
        {d.evidence && <EvidenceLine ev={d.evidence} />}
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
