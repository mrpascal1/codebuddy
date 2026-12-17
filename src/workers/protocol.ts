import type { AnalysisProgress } from '@/core/analyze';
import type { FileFacts, Lang } from '@/core/code/facts';
import type { ProjectModel } from '@/core/model';
import type { GrammarBytes, GrammarId } from '@/core/parse/treeSitter';
import type { FileKind } from '@/core/scan/ignore';

/**
 * A file the worker may ask for. Only metadata crosses to the worker: WebKit workers on file:// cannot read
 * any Blob (NotReadableError), so the main thread reads contents on request and transfers the bytes.
 */
export interface WorkerFile {
  path: string;
  kind: FileKind;
  size: number;
  lastModified: number;
}

/** Messages to the analysis worker. Every request carries an id; replies echo it. */
export type WorkerRequest =
  | { id: number; type: 'init'; bytes: GrammarBytes }
  | { id: number; type: 'probe'; samples: { grammar: GrammarId; source: string }[] }
  | { id: number; type: 'analyze'; name: string; files: WorkerFile[] }
  /** Parse source files sent with their bytes (transferred), reply with their facts. */
  | { id: number; type: 'extract'; files: { path: string; lang: Lang; bytes: ArrayBuffer }[] }
  /** Build the code graph from every file's facts and check module dependencies against it. */
  | { id: number; type: 'resolve'; model: ProjectModel; facts: FileFacts[]; parseMs: number }
  /** Build the DI graph from the facts and code graph of the last `resolve` (kept in the worker, not sent again). */
  | { id: number; type: 'di' };

/** Main thread's answer to a worker's file read: one entry per requested path, bytes or an error message. */
export type ReadReply = { type: 'read-reply'; readId: number; files: ({ bytes: ArrayBuffer } | { error: string })[] };

/** Everything the main thread posts to the worker. */
export type ToWorker = WorkerRequest | ReadReply;

export type ProbeResult = { grammar: GrammarId; ok: boolean; hasError: boolean; rootType: string; error?: string };

/** Final replies carry `ok`; progress messages may arrive any number of times before it. */
export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: AnalysisProgress }
  /** The worker asks the main thread for file contents. */
  | { readId: number; paths: string[] };
