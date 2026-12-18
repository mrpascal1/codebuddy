/**
 * The worker itself failed (it threw outside a request, could not start, or ran out of memory), as opposed to a
 * request that failed with a message. `detail` is the browser's text, often empty.
 */
export class WorkerCrash extends Error {
  constructor(readonly detail: string) {
    super(detail || 'The analysis worker stopped');
    this.name = 'WorkerCrash';
  }
}
