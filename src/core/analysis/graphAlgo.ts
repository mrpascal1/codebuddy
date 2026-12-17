/**
 * Graph algorithms on integer-indexed adjacency lists. Iterative, so graphs with tens of thousands of nodes don't
 * overflow the call stack.
 */

/**
 * Strongly connected components (Tarjan). Returns every component with more than one node, plus single nodes that
 * point at themselves, each as a list of node indices.
 */
export function stronglyConnected(adj: readonly (readonly number[])[]): number[][] {
  const n = adj.length;
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const out: number[][] = [];
  let next = 0;
  // Call stack of (node, position in its adjacency list).
  const work: number[] = [];

  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    work.push(root, 0);
    while (work.length) {
      const pos = work.pop()!;
      const v = work.pop()!;
      if (pos === 0) {
        index[v] = low[v] = next++;
        stack.push(v);
        onStack[v] = 1;
      }
      const edges = adj[v]!;
      let descended = false;
      for (let i = pos; i < edges.length; i++) {
        const w = edges[i]!;
        if (index[w] === -1) {
          // Come back to v at the next edge once w is done.
          work.push(v, i + 1, w, 0);
          descended = true;
          break;
        }
        if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
      }
      if (descended) continue;
      if (low[v] === index[v]) {
        const comp: number[] = [];
        let w: number;
        do {
          w = stack.pop()!;
          onStack[w] = 0;
          comp.push(w);
        } while (w !== v);
        if (comp.length > 1 || edges.includes(v)) out.push(comp.reverse());
      }
      // Hand v's low link to its caller.
      if (work.length) {
        const caller = work[work.length - 2]!;
        low[caller] = Math.min(low[caller]!, low[v]!);
      }
    }
  }
  return out;
}

/**
 * A shortest cycle through `start` that stays inside `members`, as a node list that starts and ends at `start`
 * (breadth-first, so the example shown to people is as short as it can be).
 */
export function shortestCycle(adj: readonly (readonly number[])[], members: ReadonlySet<number>, start: number): number[] {
  if (adj[start]!.includes(start)) return [start, start];
  const prev = new Map<number, number>();
  const queue = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi]!;
    for (const w of adj[v]!) {
      if (!members.has(w)) continue;
      if (w === start) {
        const path = [start];
        for (let x = v; x !== start; x = prev.get(x)!) path.push(x);
        path.push(start);
        // path is start, v, …, start backwards; flip the inner part.
        return [start, ...path.slice(1, -1).reverse(), start];
      }
      if (!prev.has(w)) {
        prev.set(w, v);
        queue.push(w);
      }
    }
  }
  return [start];
}

/**
 * Longest path (in edges) from each node to a node with no outgoing edges, counting a strongly connected component
 * as one step. `comp` maps every node to its component; components with one node and no self-loop are their own.
 */
export function longestPaths(adj: readonly (readonly number[])[]): { depth: Int32Array; next: Int32Array } {
  const n = adj.length;
  const comp = new Int32Array(n).fill(-1);
  const sccs = stronglyConnected(adj);
  sccs.forEach((c, i) => c.forEach((v) => (comp[v] = i)));
  let id = sccs.length;
  for (let v = 0; v < n; v++) if (comp[v] === -1) comp[v] = id++;
  // Condensed graph.
  const cadj: Set<number>[] = Array.from({ length: id }, () => new Set());
  for (let v = 0; v < n; v++) for (const w of adj[v]!) if (comp[v] !== comp[w]) cadj[comp[v]!]!.add(comp[w]!);
  const cdepth = new Int32Array(id).fill(-1);
  const cnext = new Int32Array(id).fill(-1);
  // Iterative post-order.
  for (let r = 0; r < id; r++) {
    if (cdepth[r] !== -1) continue;
    const work: [number, number[], number][] = [[r, [...cadj[r]!], 0]];
    cdepth[r] = -2;
    while (work.length) {
      const top = work[work.length - 1]!;
      const [c, kids] = top;
      if (top[2] < kids.length) {
        const k = kids[top[2]++]!;
        if (cdepth[k] === -1) {
          cdepth[k] = -2;
          work.push([k, [...cadj[k]!], 0]);
        }
        continue;
      }
      let best = 0;
      let via = -1;
      for (const k of kids) {
        if (cdepth[k]! + 1 > best) {
          best = cdepth[k]! + 1;
          via = k;
        }
      }
      cdepth[c] = best;
      cnext[c] = via;
      work.pop();
    }
  }
  const depth = new Int32Array(n);
  const next = new Int32Array(n).fill(-1);
  // A representative node of each component, to follow the chain.
  const rep = new Int32Array(id).fill(-1);
  for (let v = 0; v < n; v++) if (rep[comp[v]!] === -1) rep[comp[v]!] = v;
  for (let v = 0; v < n; v++) {
    depth[v] = cdepth[comp[v]!]!;
    const nc = cnext[comp[v]!]!;
    if (nc !== -1) {
      // Prefer a direct neighbour inside the next component.
      next[v] = adj[v]!.find((w) => comp[w] === nc) ?? rep[nc]!;
    }
  }
  return { depth, next };
}
