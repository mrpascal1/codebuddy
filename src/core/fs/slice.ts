/**
 * Long loops on the page's thread yield now and then, so input and painting are never held up for long (the UI
 * budget is no task over 100 ms). Workers don't need this.
 */

/** Lets the browser handle input and paint before going on (a new task, not a microtask). */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(null);
  });
}

/**
 * Returns a function to call inside long loops: it yields to the browser once `budgetMs` of work has passed since
 * the last yield, and otherwise returns at once.
 */
export function slicer(budgetMs = 8): () => Promise<void> | undefined {
  let since = performance.now();
  return () => {
    if (performance.now() - since < budgetMs) return undefined;
    return nextTask().then(() => {
      since = performance.now();
    });
  };
}

/**
 * Waits until the browser has drawn a frame. Used between pieces of canvas work, so each frame only has one piece
 * to style and draw (MessageChannel tasks can run several pieces before the next frame). In a hidden tab, where
 * frames stop, it waits for a task instead.
 */
export function nextFrame(): Promise<void> {
  if (typeof document === 'undefined' || document.hidden || typeof requestAnimationFrame !== 'function') return nextTask();
  return new Promise((resolve) => requestAnimationFrame(() => void nextTask().then(resolve)));
}
