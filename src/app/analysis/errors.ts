import type { FileKind } from '@/core/scan/ignore';
import { WorkerCrash } from '@/workers/crash';

/** The folder has nothing to analyse: no file CodeBuddy reads at all, or no Gradle build script among them. */
export class NoProjectError extends Error {
  constructor(
    readonly reason: 'empty' | 'no-gradle',
    readonly folder: string,
    /** What was found, by kind (files CodeBuddy reads only). */
    readonly found: Partial<Record<FileKind, number>>,
  ) {
    super(reason === 'empty' ? `Nothing to read in ${folder}` : `No Gradle project found in ${folder}`);
    this.name = 'NoProjectError';
  }
}

/**
 * Whether an error looks like the browser ran out of memory: a worker that stopped without saying why (browsers end
 * a worker that runs out of memory without an error message), or an allocation the engine refused.
 */
export function isOutOfMemory(e: unknown): boolean {
  if (e instanceof WorkerCrash) return !e.detail || /memory/i.test(e.detail);
  if (!(e instanceof Error)) return false;
  if (/out of memory|allocation failed/i.test(e.message)) return true;
  return e instanceof RangeError && /array length|string length|allocation|memory|Array buffer/i.test(e.message);
}

/** Advice shown with an out-of-memory error. */
export const MEMORY_TIPS = [
  'Close other tabs and apps, then try again.',
  'Turn off “Include generated code” on the start screen.',
  'Use a 64-bit Chrome or Edge, which can give a tab the most memory.',
  'Open a smaller part of the project: the folder of one included build, for example.',
];
