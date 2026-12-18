import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { Check, Copy, Home, MemoryStick, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { MEMORY_TIPS, isOutOfMemory } from '@/app/analysis/errors';

interface Props {
  children: ReactNode;
  /** Leaves the broken screen for the start screen. */
  onReset: () => void;
}

interface State {
  error?: unknown;
  componentStack?: string;
}

/**
 * Catches an error while drawing a screen and shows what happened instead of a blank page. Nothing is sent anywhere:
 * "Copy details" puts the error on the clipboard for the person to share if they want to.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? undefined });
    console.error(error);
  }

  render() {
    if (this.state.error === undefined) return this.props.children;
    return <CrashScreen error={this.state.error} componentStack={this.state.componentStack} onReset={this.props.onReset} />;
  }
}

/** The text "Copy details" copies: what broke, where, and in which version and browser. */
export function crashDetails(error: unknown, componentStack?: string): string {
  const e = error instanceof Error ? error : new Error(String(error));
  const head = `${e.name}: ${e.message}`;
  // Chromium's stack starts with the error line; Firefox's and Safari's don't.
  const stack = e.stack ?? '';
  return [
    `CodeBuddy ${__APP_VERSION__}`,
    `Browser: ${navigator.userAgent}`,
    `Time: ${new Date().toISOString()}`,
    '',
    ...(stack.startsWith(head) ? [] : [head]),
    stack,
    componentStack ? `\nComponents:${componentStack}` : '',
  ]
    .join('\n')
    .trim();
}

function CrashScreen({ error, componentStack, onReset }: { error: unknown; componentStack?: string; onReset: () => void }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | undefined>();
  const memory = isOutOfMemory(error);
  const message = error instanceof Error ? error.message : String(error);
  const details = crashDetails(error, componentStack);
  const copy = () =>
    navigator.clipboard.writeText(details).then(
      () => setCopied('yes'),
      () => setCopied('failed'),
    );
  return (
    <main className="flex flex-1 overflow-auto p-6" data-testid="crash-screen" data-memory={memory || undefined}>
      <Card className="m-auto w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TriangleAlert className="size-4 text-destructive" aria-hidden="true" />
            {memory ? 'The browser ran out of memory' : 'Something went wrong'}
          </CardTitle>
          <CardDescription>
            {memory ? 'The page could not get the memory it needed to show this project.' : 'CodeBuddy hit an error it did not expect while showing this screen. Your files were not changed.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {memory ? (
            <Alert>
              <MemoryStick />
              <AlertTitle>Ways to make room</AlertTitle>
              <AlertDescription>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {MEMORY_TIPS.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}
          <p className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs break-all" data-testid="crash-message">
            {message || 'No message'}
          </p>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Details</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-[11px] whitespace-pre-wrap select-all">{details}</pre>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={onReset} data-testid="crash-home">
              <Home data-icon="inline-start" /> Back to start
            </Button>
            <Button variant="outline" onClick={copy} data-testid="crash-copy">
              {copied === 'yes' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
              {copied === 'yes' ? 'Copied' : 'Copy details'}
            </Button>
            {copied === 'failed' && <span className="text-xs text-muted-foreground">The browser blocked the clipboard: open Details and copy the text from there.</span>}
          </div>
          <p className="text-xs text-muted-foreground">Nothing is sent anywhere. To report it, paste the details into an issue on the project&rsquo;s GitHub page.</p>
        </CardContent>
      </Card>
    </main>
  );
}
