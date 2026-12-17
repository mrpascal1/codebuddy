import type { AnalysisProgress, StageId } from '@/core/analyze';
import type { FileFacts, Lang } from '@/core/code/facts';
import type { CodeModel } from '@/core/code/model';
import { codeLang } from '@/core/code/parseFile';
import type { DiModel } from '@/core/di/model';
import type { ProjectSource } from '@/core/fs/types';
import type { Diagnostic, ProjectModel } from '@/core/model';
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
  { id: 'parse', label: 'Parsing Java and Kotlin' },
  { id: 'resolve', label: 'Linking classes' },
  { id: 'di', label: 'Building the dependency-injection graph' },
  { id: 'model', label: 'Building the graphs' },
];

/** Files per parse request, and the most bytes one request carries. */
const BATCH_FILES = 64;
const BATCH_BYTES = 1 << 20;

type CacheEntry = { size: number; lastModified: number; facts: FileFacts };
/**
 * Parsed facts of folders opened in this tab, so a re-scan only parses files whose size or date changed. Held in
 * memory only, and gone when the tab closes.
 */
const parseCache = new WeakMap<ProjectSource, Map<string, CacheEntry>>();

/**
 * Lists the project's files on the main thread, reads build scripts in one worker, parses source files in a pool of
 * workers, then links classes in the first worker. Workers ask for (or are sent) file bytes by the main thread, see
 * WorkerFile. Cancelling terminates every worker at once.
 */
export async function runAnalysis(
  source: ProjectSource,
  options: ScanOptions,
  onProgress: (p: PipelineProgress) => void,
  signal: AbortSignal,
): Promise<ProjectModel> {
  const t0 = performance.now();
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

  const sources = files.flatMap((f) => {
    const lang = codeLang(f.path, f.kind);
    return lang ? [{ ...f, lang }] : [];
  });
  const cache = parseCache.get(source) ?? new Map<string, CacheEntry>();
  const fresh = new Map<string, CacheEntry>();
  const facts: FileFacts[] = [];
  const todo: (WorkerFile & { lang: Lang })[] = [];
  for (const f of sources) {
    const hit = cache.get(f.path);
    if (hit && hit.size === f.size && hit.lastModified === f.lastModified) {
      facts.push(hit.facts);
      fresh.set(f.path, hit);
    } else todo.push(f);
  }

  const readFile = (path: string) => {
    const blob = blobs.get(path);
    if (!blob) return Promise.reject(new Error('not in the scanned file list'));
    return blob.arrayBuffer();
  };
  const poolSize = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1, Math.ceil(todo.length / 200)));
  const workers: AnalysisWorkerClient[] = [];
  const stop = () => workers.forEach((w) => w.terminate());
  signal.addEventListener('abort', stop, { once: true });
  try {
    const grammar = await loadGrammarBytes();
    const main = new AnalysisWorkerClient();
    main.readFile = readFile;
    workers.push(main);
    for (let i = 1; i < poolSize; i++) workers.push(new AnalysisWorkerClient());
    // Every worker compiles the grammars while the first one reads the build scripts.
    const ready = workers.map((w) => w.request({ type: 'init', bytes: grammar }));
    await ready[0];
    const model = await main.request<ProjectModel>(
      { type: 'analyze', name: source.name, files },
      { onProgress: (p) => onProgress({ ...p, files: counts }) },
    );
    await Promise.all(ready);

    // Parse in batches, each worker taking the next batch when it finishes one.
    const tParse = performance.now();
    let next = 0;
    let parsed = 0;
    onProgress({ stage: 'parse', done: 0, total: todo.length, files: counts });
    const takeBatch = () => {
      const batch: typeof todo = [];
      let bytes = 0;
      while (next < todo.length && batch.length < BATCH_FILES && (bytes < BATCH_BYTES || batch.length === 0)) {
        const f = todo[next++]!;
        batch.push(f);
        bytes += f.size;
      }
      return batch;
    };
    await Promise.all(
      workers.map(async (w) => {
        for (let batch = takeBatch(); batch.length; batch = takeBatch()) {
          const payload = await Promise.all(batch.map(async (f) => ({ path: f.path, lang: f.lang, bytes: await readFile(f.path) })));
          const out = await w.request<FileFacts[]>({ type: 'extract', files: payload }, { transfer: payload.map((p) => p.bytes) });
          out.forEach((ff, i) => {
            facts.push(ff);
            const src = batch[i]!;
            fresh.set(src.path, { size: src.size, lastModified: src.lastModified, facts: ff });
          });
          parsed += out.length;
          onProgress({ stage: 'parse', done: parsed, total: todo.length, files: counts });
        }
      }),
    );
    parseCache.set(source, fresh);
    const parseMs = performance.now() - tParse;
    for (const w of workers.slice(1)) w.terminate();

    onProgress({ stage: 'resolve', done: 0, total: 1, files: counts });
    // Same order on every run, whatever order the pool finished in.
    facts.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const { code, diagnostics } = await main.request<{ code: CodeModel; diagnostics: Diagnostic[] }>({ type: 'resolve', model, facts, parseMs });
    onProgress({ stage: 'di', done: 0, total: 1, files: counts });
    const di = await main.request<DiModel>({ type: 'di' });
    onProgress({ stage: 'model', done: 1, total: 1, files: counts });
    return { ...model, code, di, diagnostics: [...model.diagnostics, ...diagnostics], stats: { ...model.stats, ms: Math.round(performance.now() - t0) } };
  } catch (e) {
    signal.throwIfAborted();
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
