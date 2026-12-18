import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Boxes, FileJson, FolderOpen, FolderX, Layers, Library, Lock, Network, Package, Puzzle, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { sourceFromDrop } from '@/core/fs/browserSources';
import { useFolderPicker } from './useFolderPicker';
import type { ProjectSource } from '@/core/fs/types';
import type { ScanOptions } from '@/core/scan/ignore';
import { Logo } from '@/app/shell/AppHeader';
import { DeveloperAvatar } from '@/app/about/AboutDialog';
import { DEVELOPER } from '@/app/about/developer';
import type { Snapshot } from '@/core/snapshot';
import { AnalysisSession } from '@/app/analysis/session';

const FEATURES = [
  { icon: Boxes, label: 'Modules' },
  { icon: Layers, label: 'Classes' },
  { icon: Package, label: 'Packages' },
  { icon: Library, label: 'Libraries' },
  { icon: Puzzle, label: 'Dagger / Hilt' },
  { icon: Network, label: 'Koin' },
];

interface Props {
  options: ScanOptions;
  onOptionsChange: (o: ScanOptions) => void;
  onOpen: (source: ProjectSource) => void;
  /** Takes ownership of the session. */
  onSnapshot: (snapshot: Snapshot, session: AnalysisSession) => void;
  onAbout: () => void;
  /** The last folder opened had nothing CodeBuddy reads (its name, or '' when the browser didn't say). */
  emptyFolder?: string;
}

export function HomeView({ options, onOptionsChange, onOpen, onSnapshot, onAbout, emptyFolder }: Props) {
  const jsonRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [empty, setEmpty] = useState(emptyFolder);
  useEffect(() => setEmpty(emptyFolder), [emptyFolder]);
  const { open, input, canPick } = useFolderPicker(
    (src) => {
      setEmpty(undefined);
      onOpen(src);
    },
    (folder) => setEmpty(folder ?? ''),
  );

  const openJson = async (file: File) => {
    try {
      // Parsed in a worker: a large file would otherwise hold up the page for seconds.
      const { snapshot, session } = await AnalysisSession.openSnapshot(await file.text());
      onSnapshot(snapshot, session);
    } catch (e) {
      toast.error('Could not open the saved analysis', { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const only = e.dataTransfer.files.length === 1 ? e.dataTransfer.files[0] : undefined;
    if (only && only.name.toLowerCase().endsWith('.json')) {
      void openJson(only);
      return;
    }
    // sourceFromDrop reads the DataTransfer synchronously before its first await.
    sourceFromDrop(e.dataTransfer)
      .then((src) => (src ? onOpen(src) : toast.error('Drop a folder', { description: 'Drag the Android project folder itself, not files inside it.' })))
      .catch((err) => toast.error('Could not open the dropped folder', { description: String(err) }));
  };

  // Auto margins (not items-center) centre the content when it fits and let it scroll
  // from the very top when the window is shorter than it.
  return (
    <main className="flex flex-1 overflow-auto p-6">
      <div className="m-auto w-full max-w-2xl">
        <div className="mb-6 flex justify-center">
          <BuiltByChip onClick={onAbout} testId="about-credit-top" />
        </div>
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="mb-4 size-12" />
          <h1 className="text-3xl font-semibold tracking-tight">Map your Android project</h1>
          <p className="mt-2 max-w-md text-balance text-muted-foreground">
            Module, class, package, library and dependency-injection graphs for Java and Kotlin, built right here in your browser.
          </p>
        </div>

        <section
          aria-label="Open an Android project"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center gap-4 rounded-2xl border-2 border-dashed bg-card px-6 py-10 transition-colors',
            dragging ? 'border-primary bg-primary/5' : 'border-border',
          )}
        >
          <div className="flex size-12 items-center justify-center rounded-full bg-muted">
            {dragging ? <Upload className="size-5" /> : <FolderOpen className="size-5" />}
          </div>
          <div className="text-center">
            <p className="font-medium">{dragging ? 'Drop to open' : 'Drop your project folder here'}</p>
            <p className="text-sm text-muted-foreground">The folder that contains settings.gradle(.kts), or a saved analysis (.json)</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="lg" onClick={open} data-testid="open-project">
              <FolderOpen data-icon="inline-start" />
              Open project folder
            </Button>
            <Button size="lg" variant="outline" onClick={() => jsonRef.current?.click()} data-testid="open-snapshot">
              <FileJson data-icon="inline-start" />
              Open saved analysis
            </Button>
          </div>
          <input
            ref={jsonRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="snapshot-input"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              if (f) void openJson(f);
              e.currentTarget.value = '';
            }}
          />
          {input}
          {!canPick && (
            <p className="max-w-sm text-center text-xs text-muted-foreground">
              This browser opens folders as a one-time upload; to re-scan after changes, open the folder again. Chrome and Edge can re-scan in place.
            </p>
          )}
        </section>
        {empty !== undefined && (
          <Alert className="mt-4" data-testid="empty-folder">
            <FolderX />
            <AlertTitle>{empty ? <>Nothing to read in <span className="font-mono">{empty}</span></> : 'That folder is empty'}</AlertTitle>
            <AlertDescription>
              CodeBuddy found no Gradle build scripts, Kotlin, Java, manifest or properties files in it (build output, .git, .gradle and IDE folders
              are skipped). Open the folder that contains settings.gradle or settings.gradle.kts.
            </AlertDescription>
          </Alert>
        )}

        <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3">
          <div>
            <Label htmlFor="include-generated" className="text-sm font-medium">Include generated code</Label>
            <p className="text-xs text-muted-foreground">Also read build/generated (Hilt, KSP, kapt output). Slower; off by default.</p>
          </div>
          <Switch
            id="include-generated"
            checked={options.includeGenerated}
            onCheckedChange={(v) => onOptionsChange({ ...options, includeGenerated: v })}
          />
        </div>

        <ul className="mt-8 flex flex-wrap justify-center gap-2" aria-label="What CodeBuddy analyzes">
          {FEATURES.map(({ icon: Icon, label }) => (
            <li key={label} className="flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground">
              <Icon className="size-3.5" />
              {label}
            </li>
          ))}
        </ul>

        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" />
          Works offline. Your code never leaves this computer and nothing is saved in the browser.
        </p>

        <div className="mt-6 flex justify-center">
          <BuiltByChip onClick={onAbout} testId="about-credit" />
        </div>
      </div>
    </main>
  );
}

/** "Built by …" with the developer's photo; opens About. Shown at the top and the bottom of the start page. */
function BuiltByChip({ onClick, testId }: { onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="flex items-center gap-2 rounded-full border bg-background py-1 pr-3 pl-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <DeveloperAvatar className="size-5" />
      <span>
        Built by <span className="font-medium text-foreground">{DEVELOPER.name}</span>
      </span>
    </button>
  );
}
