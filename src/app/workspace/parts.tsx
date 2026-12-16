import { ChevronRight, FileCode2, GitBranch } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { DependencyEdge, Evidence, ModuleKind, ViaStep } from '@/core/model';
import { KIND_LABEL, kindColor } from '@/app/graph/palette';
import { useTheme } from '@/app/theme/ThemeProvider';

export function KindDot({ kind, className }: { kind: ModuleKind; className?: string }) {
  const { theme } = useTheme();
  return <span aria-hidden="true" className={cn('inline-block size-2.5 shrink-0 rounded-full', className)} style={{ background: kindColor(kind, theme) }} />;
}

export function KindBadge({ kind }: { kind: ModuleKind }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <KindDot kind={kind} className="size-2" />
      {KIND_LABEL[kind]}
    </Badge>
  );
}

export function ConfigBadge({ edge }: { edge: DependencyEdge }) {
  const tone =
    edge.config.scope !== 'main'
      ? 'text-muted-foreground'
      : edge.config.category === 'api'
        ? 'font-semibold'
        : '';
  return (
    <code className={cn('rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] leading-none', tone)} title={describeConfig(edge)}>
      {edge.configuration}
    </code>
  );
}

export function describeConfig(e: DependencyEdge): string {
  const parts = [e.config.base];
  if (e.config.scope !== 'main') parts.push(`scope: ${e.config.scope}`);
  if (e.config.variant) parts.push(`variant: ${e.config.variant}`);
  if (e.config.sourceSet) parts.push(`source set: ${e.config.sourceSet}`);
  return parts.join(' · ');
}

export function EvidenceLine({ ev, className }: { ev: Evidence; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="flex min-w-0 items-center gap-1 font-mono text-[11px] text-muted-foreground" title={`${ev.file}:${ev.line}`}>
        <FileCode2 className="size-3 shrink-0" />
        {/* The folder truncates first so the file name and line always stay visible. */}
        <span className="flex min-w-0">
          {ev.file.includes('/') && <span className="min-w-0 truncate">{ev.file.slice(0, ev.file.lastIndexOf('/') + 1)}</span>}
          <span className="shrink-0 text-foreground/80">
            {ev.file.slice(ev.file.lastIndexOf('/') + 1)}:{ev.line}
          </span>
        </span>
      </div>
      {ev.text && (
        <pre className="mt-1 overflow-x-auto rounded-md border bg-muted/50 px-2 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">{ev.text}</pre>
      )}
    </div>
  );
}

const VIA_LABEL: Record<ViaStep['kind'], string> = {
  convention: 'Convention plugin',
  script: 'Script plugin',
  allprojects: 'allprojects { }',
  subprojects: 'subprojects { }',
  bundle: 'Catalog bundle',
  substitution: 'Composite build substitution',
};

export function ViaChain({ via }: { via: ViaStep[] }) {
  return (
    <ol className="space-y-1.5">
      {via.map((v, i) => (
        <li key={i} className="flex gap-2 text-xs">
          <GitBranch className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div>
              <span className="text-muted-foreground">{VIA_LABEL[v.kind]}</span> <code className="font-mono text-[11px] break-all">{v.name}</code>
            </div>
            {v.evidence && <EvidenceLine ev={v.evidence} className="mt-1" />}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** One dependency declaration, expandable to its evidence. */
export function EdgeRow({ edge, target, onTarget }: { edge: DependencyEdge; target: React.ReactNode; onTarget?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-md border bg-card">
      <div className="flex items-center gap-1 px-1 py-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? 'Hide where this is declared' : 'Show where this is declared'}
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        </button>
        <div className="min-w-0 flex-1">
          {onTarget ? (
            <button type="button" onClick={onTarget} className="max-w-full truncate text-left font-mono text-xs hover:underline">
              {target}
            </button>
          ) : (
            <span className="block truncate font-mono text-xs">{target}</span>
          )}
        </div>
        <ConfigBadge edge={edge} />
        {edge.confidence === 'inferred' && (
          <Badge variant="outline" className="text-[10px]" title="Declared under a condition that cannot be evaluated without running Gradle">
            inferred
          </Badge>
        )}
        {edge.via?.length ? (
          <Badge variant="secondary" className="text-[10px]" title={edge.via.map((v) => v.name).join(' → ')}>
            via {edge.via[0]!.kind}
          </Badge>
        ) : null}
      </div>
      {open && (
        <div className="space-y-2 border-t px-3 py-2">
          <EvidenceLine ev={edge.evidence} />
          {edge.conditions?.length ? <p className="text-xs text-muted-foreground">Only when: {edge.conditions.join(' and ')}</p> : null}
          {edge.via?.length ? <ViaChain via={edge.via} /> : null}
          {edge.version && <p className="text-xs text-muted-foreground">Version {edge.version}</p>}
        </div>
      )}
    </li>
  );
}

export function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h3 className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {children}
      {count !== undefined && <span className="rounded-full bg-muted px-1.5 font-mono text-[10px] normal-case">{count}</span>}
    </h3>
  );
}
