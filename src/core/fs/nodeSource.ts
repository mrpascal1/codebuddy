// Node-only source used by tests and scripts. Never imported by the browser app.
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { classifyFile, shouldEnterDir, type ScanOptions } from '@/core/scan/ignore';
import type { ProjectFile, ProjectSource } from './types';

export class NodeFsSource implements ProjectSource {
  readonly origin = 'node' as const;
  readonly name: string;
  constructor(private readonly root: string) {
    this.name = basename(root);
  }

  async *files(opts: ScanOptions, signal?: AbortSignal): AsyncIterable<ProjectFile> {
    const stack = [''];
    while (stack.length) {
      signal?.throwIfAborted();
      const rel = stack.pop()!;
      const entries = await readdir(join(this.root, rel), { withFileTypes: true });
      for (const e of entries) {
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (shouldEnterDir(rel, e.name, opts)) stack.push(childRel);
          continue;
        }
        const kind = classifyFile(childRel);
        if (!kind) continue;
        const abs = join(this.root, childRel);
        const st = await stat(abs).catch(() => null); // broken symlink
        if (!st?.isFile()) continue;
        yield { path: childRel, kind, size: st.size, lastModified: st.mtimeMs, read: () => readFile(abs, 'utf8') };
      }
    }
  }
}
