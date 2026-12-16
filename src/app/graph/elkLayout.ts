import ELK, { type ElkNode } from 'elkjs/lib/elk-api.js';
import elkWorkerSource from 'elkjs/lib/elk-worker.min.js?raw';

/**
 * ELK runs in a classic Worker built from an inlined blob, so layout never blocks the UI
 * and nothing is fetched from disk (file:// safe). cytoscape-elk is not used because it
 * always runs ELK on the main thread.
 */
let elk: InstanceType<typeof ELK> | undefined;

function instance(): InstanceType<typeof ELK> {
  if (!elk) {
    const url = URL.createObjectURL(new Blob([elkWorkerSource], { type: 'text/javascript' }));
    elk = new ELK({ workerFactory: () => new Worker(url) });
  }
  return elk;
}

export function elkLayout(graph: ElkNode): Promise<ElkNode> {
  return instance().layout(graph);
}
