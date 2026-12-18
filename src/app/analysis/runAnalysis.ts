import type { AnalysisProgress, StageId } from '@/core/analyze';
import { setInsights } from '@/core/analysis/insights';
import type { FileFacts, Lang } from '@/core/code/facts';
import { codeLang } from '@/core/code/parseFile';
import { nextTask } from '@/core/fs/slice';
import type { ProjectSource } from '@/core/fs/types';
import type { ProjectModel } from '@/core/model';
import type { FileKind, ScanOptions } from '@/core/scan/ignore';
import { CHUNK_ITEMS } from '@/workers/chunks';
import { AnalysisWorkerClient } from '@/workers/client';
import { loadGrammarBytes } from '@/workers/grammarAssets';
import type { AnalysisResult, WorkerFile } from '@/workers/protocol';
import { AnalysisSession } from './session';
import { NoProjectError } from './errors';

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

/** A finished analysis and the worker that keeps its model for the workspace (see AnalysisSession). */
export interface Analysed {
  model: ProjectModel;
  session: AnalysisSession;
}

/**
 * Lists the project's files on the main thread, reads build scripts in one worker, parses source files in a pool of
 * workers, then links classes in the first worker. Workers ask for (or are sent) file bytes by the main thread, see
 * WorkerFile. Parsed facts go on to the first worker a batch at a time, and the result comes back in pieces, so the
 * page never decodes one huge message. The first worker stays alive afterwards with the whole model; the caller
 * owns it. Cancelling terminates every worker at once.
 */
export async function runAnalysis(
  source: ProjectSource,
  options: ScanOptions,
  onProgress: (p: PipelineProgress) => void,
  signal: AbortSignal,
): Promise<Analysed> {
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
  if (!files.length) throw new NoProjectError('empty', source.name, counts);
  if (!counts['gradle-kts'] && !counts['gradle-groovy']) throw new NoProjectError('no-gradle', source.name, counts);

  const sources = files.flatMap((f) => {
    const lang = codeLang(f.path, f.kind);
    return lang ? [{ ...f, lang }] : [];
  });
  const cache = parseCache.get(source) ?? new Map<string, CacheEntry>();
  const fresh = new Map<string, CacheEntry>();
  const cached: FileFacts[] = [];
  const todo: (WorkerFile & { lang: Lang })[] = [];
  for (const f of sources) {
    const hit = cache.get(f.path);
    if (hit && hit.size === f.size && hit.lastModified === f.lastModified) {
      cached.push(hit.facts);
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
  let ok = false;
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
    // Facts of unchanged files (re-scan) go to the first worker in pieces, one task each.
    const sent: Promise<unknown>[] = [];
    for (let i = 0; i < cached.length; i += CHUNK_ITEMS) {
      sent.push(main.request({ type: 'facts', facts: cached.slice(i, i + CHUNK_ITEMS) }));
      await nextTask();
    }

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
          sent.push(main.request({ type: 'facts', facts: out }));
          out.forEach((ff, i) => {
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

    await Promise.all(sent);

    onProgress({ stage: 'resolve', done: 0, total: 1, files: counts });
    await main.request({ type: 'resolve', parseMs });
    onProgress({ stage: 'di', done: 0, total: 1, files: counts });
    await main.request({ type: 'di' });
    onProgress({ stage: 'model', done: 0, total: 1, files: counts });
    const { code, di, diagnostics, insights } = await main.request<AnalysisResult>({ type: 'result' });
    const stats = { ...model.stats, ms: Math.round(performance.now() - t0) };
    const whole: ProjectModel = { ...model, code, di, diagnostics: [...model.diagnostics, ...diagnostics], stats };
    setInsights(whole, insights);
    await main.request({ type: 'stats', stats });
    onProgress({ stage: 'model', done: 1, total: 1, files: counts });
    ok = true;
    return { model: whole, session: new AnalysisSession(main, whole) };
  } catch (e) {
    signal.throwIfAborted();
    throw e;
  } finally {
    signal.removeEventListener('abort', stop);
    // On success the first worker lives on as the session; everything else stops.
    if (ok) workers.slice(1).forEach((w) => w.terminate());
    else stop();
  }
}
