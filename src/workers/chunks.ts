/**
 * Large results cross from a worker to the page in pieces. Decoding one big message (50k classes, 50k bindings)
 * blocks the page for hundreds of milliseconds in a single task; decoding the same data as many messages of a few
 * thousand items each spreads it over many short tasks, so the page keeps answering clicks.
 *
 * `splitLarge` swaps every array longer than `max` (found in plain objects and arrays, down to `depth` levels) for a
 * marker and returns those arrays separately; `joinLarge` puts them back.
 */

/** Items per message. */
export const CHUNK_ITEMS = 2000;

interface Marker {
  __chunked: number;
}

const isMarker = (v: unknown): v is Marker => typeof v === 'object' && v !== null && typeof (v as Marker).__chunked === 'number' && Object.keys(v).length === 1;
const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype;

export function splitLarge(value: unknown, max = CHUNK_ITEMS, depth = 4): { skeleton: unknown; arrays: unknown[][] } {
  const arrays: unknown[][] = [];
  const walk = (v: unknown, d: number): unknown => {
    if (Array.isArray(v)) {
      if (v.length > max) {
        arrays.push(v);
        return { __chunked: arrays.length - 1 } satisfies Marker;
      }
      return d > 0 ? v.map((x) => walk(x, d - 1)) : v;
    }
    if (isPlain(v) && d > 0) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v)) out[k] = walk(v[k], d - 1);
      return out;
    }
    return v;
  };
  return { skeleton: walk(value, depth), arrays };
}

export function joinLarge(skeleton: unknown, arrays: unknown[][], depth = 4): unknown {
  const walk = (v: unknown, d: number): unknown => {
    if (isMarker(v)) {
      const a = arrays[v.__chunked];
      if (!a) throw new Error(`Missing chunked array ${v.__chunked}`);
      return a;
    }
    if (Array.isArray(v)) return d > 0 ? v.map((x) => walk(x, d - 1)) : v;
    if (isPlain(v) && d > 0) {
      for (const k of Object.keys(v)) v[k] = walk(v[k], d - 1);
      return v;
    }
    return v;
  };
  return walk(skeleton, depth);
}
