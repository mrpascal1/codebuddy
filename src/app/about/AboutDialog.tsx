import { useRef } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { version } from '../../../package.json';
import { LinkGlyph } from './BrandIcons';
import { BUILT_WITH, DEVELOPER, SOURCE_URL } from './developer';

/** External links open in a new tab and never share this page with the target. */
const external = (url: string) => (url.startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' });

export function DeveloperAvatar({ className }: { className?: string }) {
  return <img src={DEVELOPER.photo} alt="" className={`rounded-full object-cover ${className ?? ''}`} draggable={false} />;
}

/** A faint picture of a dependency graph behind the banner, echoing the logo. */
function BannerGraph() {
  const nodes: [number, number][] = [
    [40, 30], [110, 70], [180, 24], [250, 64], [330, 30], [400, 76], [470, 36], [120, 118], [300, 112], [440, 120],
  ];
  const edges: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [1, 7], [3, 8], [8, 9], [5, 9], [2, 4]];
  return (
    <svg viewBox="0 0 512 128" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full text-primary/25" aria-hidden="true">
      {edges.map(([a, b]) => {
        const [x1, y1] = nodes[a]!;
        const [x2, y2] = nodes[b]!;
        return <line key={`${a}-${b}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="1.5" />;
      })}
      {nodes.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 6 : 4} fill="currentColor" />
      ))}
    </svg>
  );
}

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  // The dialog is opened from several places (header, Home credit, palette) rather than one
  // Radix trigger, so remember what had focus and give it back on close.
  const returnTo = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-xl"
        data-testid="about-dialog"
        onOpenAutoFocus={() => {
          returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(e) => {
          const el = returnTo.current;
          returnTo.current = null;
          if (el?.isConnected) {
            e.preventDefault();
            el.focus();
          }
        }}
      >
        <div className="relative h-28 shrink-0 overflow-hidden rounded-t-xl bg-linear-to-br from-primary/20 via-primary/10 to-transparent">
          <BannerGraph />
        </div>

        <div className="flex flex-col items-center px-6 pb-6 text-center">
          <img
            src={DEVELOPER.photo}
            alt={DEVELOPER.name}
            data-testid="about-photo"
            draggable={false}
            className="-mt-14 size-28 rounded-full object-cover shadow-md ring-4 ring-popover"
          />
          <DialogTitle className="mt-3 text-xl font-semibold tracking-tight">{DEVELOPER.name}</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">{DEVELOPER.headline}</DialogDescription>
          <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5" aria-hidden="true" />
            {DEVELOPER.location}
          </p>

          <div className="mt-4 space-y-2 text-left text-sm leading-relaxed text-foreground/90">
            {DEVELOPER.bio.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>

          <ul className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2" aria-label="Contact and profiles">
            {DEVELOPER.links.map((l) => (
              <li key={l.label}>
                <a
                  href={l.url}
                  {...external(l.url)}
                  data-testid={`about-link-${l.icon}`}
                  className="group flex items-center gap-3 rounded-lg border bg-background px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground group-hover:bg-primary group-hover:text-primary-foreground">
                    <LinkGlyph icon={l.icon} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{l.label}</span>
                    <span className="block truncate text-xs text-muted-foreground" title={l.detail}>{l.detail}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>

          <Separator className="my-5" />

          <section className="w-full text-left" aria-labelledby="about-built-with">
            <h3 id="about-built-with" className="text-sm font-semibold">
              {BUILT_WITH.title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{BUILT_WITH.summary}</p>
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Technologies">
              {BUILT_WITH.stack.map((t) => (
                <li key={t} className="rounded-full border bg-background px-2.5 py-0.5 text-xs text-muted-foreground">
                  {t}
                </li>
              ))}
            </ul>
          </section>

          <p className="mt-5 flex items-center gap-1.5 text-xs text-muted-foreground">
            CodeBuddy v{version}
            <span aria-hidden="true">·</span>
            <a href={SOURCE_URL} {...external(SOURCE_URL)} className="inline-flex items-center gap-1 underline-offset-2 hover:text-foreground hover:underline" data-testid="about-source">
              Source on GitHub
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
