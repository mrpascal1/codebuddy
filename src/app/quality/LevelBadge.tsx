import { cn } from '@/lib/utils';
import { useTheme } from '@/app/theme/ThemeProvider';
import { levelColor, levelInk } from '@/app/graph/palette';
import { LEVEL_LABEL, LEVELS, type Level } from '@/core/quality/levels';

/** A level written out on its colour, so the colour never carries the meaning alone. */
export function LevelBadge({ level, short, className }: { level: Level | undefined; short?: boolean; className?: string }) {
  const { theme } = useTheme();
  const label = level === undefined ? 'n/a' : LEVEL_LABEL[level];
  return (
    <span
      className={cn('inline-flex h-5 shrink-0 items-center rounded px-1.5 text-[11px] font-medium whitespace-nowrap', level === undefined && 'border bg-transparent text-muted-foreground', className)}
      style={level === undefined ? undefined : { background: levelColor(level, theme), color: levelInk(level, theme) }}
      title={level === undefined ? 'Not meaningful for this class' : `Level: ${label}`}
      data-level={level ?? 'none'}
    >
      {short && level !== undefined ? SHORT[level] : label}
    </span>
  );
}

const SHORT: Record<Level, string> = { 0: 'Low', 1: 'Low-med', 2: 'Med-high', 3: 'High', 4: 'V. high' };

/** A small square of a level's colour (beside a written value). */
export function LevelDot({ level, className }: { level: Level | undefined; className?: string }) {
  const { theme } = useTheme();
  return <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-[2px]', className)} style={{ background: levelColor(level, theme) }} />;
}

/** The five levels in order, for legends. */
export function LevelLegend({ title, className }: { title?: string; className?: string }) {
  const { theme } = useTheme();
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground', className)} data-testid="quality-legend">
      {title && <span className="font-medium text-foreground">{title}</span>}
      {LEVELS.map((l) => (
        <span key={l} className="inline-flex items-center gap-1">
          <span className="inline-block size-2.5 rounded-[2px]" style={{ background: levelColor(l, theme) }} />
          {LEVEL_LABEL[l]}
        </span>
      ))}
    </div>
  );
}
