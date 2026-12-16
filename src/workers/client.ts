import type { AnalysisProgress } from '@/core/analyze';
import type { ReadReply, WorkerRequest, WorkerResponse } from './protocol';
import AnalysisWorker from './analysis.worker?worker&inline';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: AnalysisProgress) => void };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Promise wrapper around one analysis worker. */
export class AnalysisWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  /** Answers the worker's file reads; set before an analyze request. */
  readFile?: (path: string) => Promise<ArrayBuffer>;

  constructor() {
    this.worker = new AnalysisWorker();
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      if ('readId' in ev.data) {
        void this.answerRead(ev.data.readId, ev.data.paths);
        return;
      }
      const p = this.pending.get(ev.data.id);
      if (!p) return;
      if ('progress' in ev.data) {
        p.onProgress?.(ev.data.progress);
        return;
      }
      this.pending.delete(ev.data.id);
      if (ev.data.ok) p.resolve(ev.data.result);
      else p.reject(new Error(ev.data.error));
    };
    this.worker.onerror = (ev) => {
      const err = new Error(ev.message || 'Worker failed to start');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  request<T>(msg: DistributiveOmit<WorkerRequest, 'id'>, opts: { transfer?: Transferable[]; onProgress?: (p: AnalysisProgress) => void } = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress });
      this.worker.postMessage({ ...msg, id } as WorkerRequest, opts.transfer ?? []);
    });
  }

  private async answerRead(readId: number, paths: string[]) {
    const files: ReadReply['files'] = await Promise.all(
      paths.map(async (path) => {
        try {
          if (!this.readFile) throw new Error('no file reader set');
          return { bytes: await this.readFile(path) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      }),
    );
    const transfer = files.flatMap((f) => ('bytes' in f ? [f.bytes] : []));
    this.worker.postMessage({ type: 'read-reply', readId, files } satisfies ReadReply, transfer);
  }

  /** Stops the worker immediately; pending requests reject. Used for cancel. */
  terminate(): void {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('Worker terminated'));
    this.pending.clear();
  }
}
