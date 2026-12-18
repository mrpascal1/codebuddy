import ELK, { type ElkNode } from 'elkjs/lib/elk-api.js';
import elkWorkerSource from 'elkjs/lib/elk-worker.min.js?raw';

/**
 * ELK runs in a classic Worker built from an inlined blob, so layout never blocks the UI and nothing is fetched from
 * disk (file:// safe). cytoscape-elk is not used because it always runs ELK on the main thread.
 *
 * Each layout gets its own worker: a layout nobody waits for any more is stopped by ending its worker (ELK has no
 * other way to cancel), and a slow layout doesn't hold up the next one.
 */
let url: string | undefined;

export function elkLayout(graph: ElkNode, signal?: AbortSignal): Promise<ElkNode> {
  url ??= URL.createObjectURL(new Blob([elkWorkerSource], { type: 'text/javascript' }));
  const workerUrl = url;
  return new Promise<ElkNode>((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const elk = new ELK({ workerFactory: () => new Worker(workerUrl) });
    const abort = () => {
      elk.terminateWorker();
      reject(abortError());
    };
    signal?.addEventListener('abort', abort, { once: true });
    elk
      .layout(graph)
      .then(resolve, reject)
      .finally(() => {
        signal?.removeEventListener('abort', abort);
        elk.terminateWorker();
      });
  });
}

export const abortError = () => new DOMException('The layout was cancelled', 'AbortError');
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
