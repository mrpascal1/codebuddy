import type { AnalysisProgress } from '@/core/analyze';
import { joinLarge } from './chunks';
import { WorkerCrash } from './crash';

export { WorkerCrash };
import type { ReadReply, WorkerRequest, WorkerResponse } from './protocol';
import AnalysisWorker from './analysis.worker?worker&inline';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: AnalysisProgress) => void; arrays: unknown[][] };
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
      if ('chunk' in ev.data) {
        const into = (p.arrays[ev.data.chunk] ??= []);
        for (const item of ev.data.items) into.push(item);
        return;
      }
      this.pending.delete(ev.data.id);
      if (!ev.data.ok) p.reject(new Error(ev.data.error));
      else if (!ev.data.arrays) p.resolve(ev.data.result);
      else {
        for (let i = 0; i < ev.data.arrays; i++) p.arrays[i] ??= [];
        p.resolve(joinLarge(ev.data.result, p.arrays));
      }
    };
    this.worker.onerror = (ev) => {
      ev.preventDefault();
      this.fail(new WorkerCrash(ev.message || ''));
    };
    this.worker.onmessageerror = () => this.fail(new Error('A reply from the analysis worker could not be read'));
  }

  request<T>(msg: DistributiveOmit<WorkerRequest, 'id'>, opts: { transfer?: Transferable[]; onProgress?: (p: AnalysisProgress) => void } = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      if (this.dead) return reject(this.dead);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress, arrays: [] });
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

  private dead?: Error;

  private fail(err: Error) {
    this.dead ??= err;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  /** Stops the worker immediately; pending requests reject. Used for cancel. */
  terminate(): void {
    this.worker.terminate();
    this.fail(new Error('Worker terminated'));
  }
}
