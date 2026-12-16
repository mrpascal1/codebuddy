import { useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import { ThemeProvider } from '@/app/theme/ThemeProvider';
import { AppHeader } from '@/app/shell/AppHeader';
import { SystemCheckDialog } from '@/app/system/SystemCheckDialog';
import { HomeView } from '@/app/views/HomeView';
import { ScanView } from '@/app/views/ScanView';
import type { ProjectSource } from '@/core/fs/types';
import { DEFAULT_SCAN_OPTIONS, type ScanOptions } from '@/core/scan/ignore';

export function App() {
  const [source, setSource] = useState<ProjectSource | null>(null);
  const [options, setOptions] = useState<ScanOptions>(DEFAULT_SCAN_OPTIONS);
  const [checkOpen, setCheckOpen] = useState(false);

  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <div className="flex h-dvh flex-col">
          <AppHeader onSystemCheck={() => setCheckOpen(true)} />
          {source ? (
            <ScanView source={source} options={options} onBack={() => setSource(null)} />
          ) : (
            <HomeView options={options} onOptionsChange={setOptions} onOpen={setSource} />
          )}
        </div>
        <SystemCheckDialog open={checkOpen} onOpenChange={setCheckOpen} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </ThemeProvider>
  );
}
