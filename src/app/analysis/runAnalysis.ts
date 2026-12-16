import type { AnalysisProgress, StageId } from '@/core/analyze';
import type { ProjectSource } from '@/core/fs/types';
import type { ProjectModel } from '@/core/model';
import type { FileKind, ScanOptions } from '@/core/scan/ignore';
import { AnalysisWorkerClient } from '@/workers/client';
import { loadGrammarBytes } from '@/workers/grammarAssets';
import type { WorkerFile } from '@/workers/protocol';

export interface PipelineProgress extends AnalysisProgress {
  /** Files found so far by kind (updated during the read stage). */
  files: Partial<Record<FileKind, number>>;
}

export const STAGES: { id: StageId; label: string }[] = [
  { id: 'read', label: 'Reading the folder' },
  { id: 'gradle', label: 'Reading build scripts' },
  { id: 'model', label: 'Building the module graph' },
];

/**
 * Lists the project's files on the main thread, then runs the analysis in a worker that asks for file
 * contents as it needs them (see WorkerFile). Cancelling terminates the worker at once.
 */
export async function runAnalysis(
  source: ProjectSource,
  options: ScanOptions,
  onProgress: (p: PipelineProgress) => void,
  signal: AbortSignal,
): Promise<ProjectModel> {
  const files: WorkerFile[] = [];
  const blobs = new Map<string, Blob>();
  const counts: Partial<Record<FileKind, number>> = {};
  let last = 0;
  for await (const f of source.files(options, signal)) {
    if (!f.file) throw new Error(`No file data for ${f.path}`);
    files.push({ path: f.path, kind: f.kind, size: f.size, lastModified: f.lastModified });
    blobs.set(f.path, f.file);
    counts[f.kind] = (counts[f.kind] ?? 0) + 1;
    const now = performance.now();
    if (now - last > 80) {
      last = now;
      onProgress({ stage: 'read', done: files.length, total: 0, files: { ...counts } });
    }
  }
  onProgress({ stage: 'read', done: files.length, total: files.length, files: { ...counts } });
  signal.throwIfAborted();

  const client = new AnalysisWorkerClient();
  client.readFile = (path) => {
    const blob = blobs.get(path);
    if (!blob) return Promise.reject(new Error('not in the scanned file list'));
    return blob.arrayBuffer();
  };
  const stop = () => client.terminate();
  signal.addEventListener('abort', stop, { once: true });
  try {
    await client.request({ type: 'init', bytes: await loadGrammarBytes() });
    return await client.request<ProjectModel>(
      { type: 'analyze', name: source.name, files },
      { onProgress: (p) => onProgress({ ...p, files: counts }) },
    );
  } catch (e) {
    signal.throwIfAborted();
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    client.terminate();
  }
}
