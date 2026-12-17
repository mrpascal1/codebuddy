import { CircleUserRound, Moon, Sun, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTheme } from '@/app/theme/ThemeProvider';

export function Logo({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M10 11L16 22L22 11" className="stroke-primary-foreground" strokeWidth="1.8" fill="none" />
      <circle cx="10" cy="11" r="3.5" className="fill-primary-foreground" />
      <circle cx="22" cy="11" r="3.5" className="fill-primary-foreground" />
      <circle cx="16" cy="22" r="3.5" className="fill-primary-foreground" />
    </svg>
  );
}

export function AppHeader({ children, onSystemCheck, onAbout }: { children?: ReactNode; onSystemCheck: () => void; onAbout: () => void }) {
  const { theme, toggle } = useTheme();
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur">
      <div className="flex items-center gap-2">
        <Logo className="size-6" />
        <span className="text-sm font-semibold tracking-tight">CodeBuddy</span>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" onClick={onAbout} aria-label="About the developer" data-testid="about-open">
            <CircleUserRound />
          </Button>
        </TooltipTrigger>
        <TooltipContent>About the developer</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" onClick={onSystemCheck} aria-label="System check">
            <ShieldCheck />
          </Button>
        </TooltipTrigger>
        <TooltipContent>System check</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" onClick={toggle} aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}>
            {theme === 'light' ? <Moon /> : <Sun />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{theme === 'light' ? 'Dark theme' : 'Light theme'}</TooltipContent>
      </Tooltip>
    </header>
  );
}
