import { classifyFile, isPathIncluded, shouldEnterDir, type ScanOptions } from '@/core/scan/ignore';
import { slicer } from './slice';
import type { ProjectFile, ProjectSource } from './types';

/** Chrome/Edge: a FileSystemDirectoryHandle from showDirectoryPicker() or drag-and-drop. */
export class HandleSource implements ProjectSource {
  readonly origin = 'handle' as const;
  constructor(private readonly root: FileSystemDirectoryHandle) {}
  get name() {
    return this.root.name;
  }

  async *files(opts: ScanOptions, signal?: AbortSignal): AsyncIterable<ProjectFile> {
    const stack: { dir: FileSystemDirectoryHandle; rel: string }[] = [{ dir: this.root, rel: '' }];
    const pause = slicer();
    while (stack.length) {
      signal?.throwIfAborted();
      const { dir, rel } = stack.pop()!;
      for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.kind === 'directory') {
          if (shouldEnterDir(rel, entry.name, opts)) stack.push({ dir: entry as FileSystemDirectoryHandle, rel: childRel });
          continue;
        }
        await pause();
        const kind = classifyFile(childRel);
        if (!kind) continue;
        const file = await (entry as FileSystemFileHandle).getFile();
        yield { path: childRel, kind, size: file.size, lastModified: file.lastModified, read: () => file.text(), file };
      }
    }
  }
}

/** Every browser: the FileList from <input webkitdirectory>. Paths start with the folder name. */
export class FileListSource implements ProjectSource {
  readonly origin = 'file-list' as const;
  readonly name: string;
  constructor(private readonly list: ArrayLike<File>) {
    const first = list[0]?.webkitRelativePath ?? '';
    this.name = first.split('/')[0] || 'project';
  }

  async *files(opts: ScanOptions, signal?: AbortSignal): AsyncIterable<ProjectFile> {
    // Without the pauses, 50k files are listed in one task of several seconds (the generator only awaits microtasks).
    const pause = slicer();
    for (let i = 0; i < this.list.length; i++) {
      await pause();
      if (i % 2000 === 0) signal?.throwIfAborted();
      const file = this.list[i]!;
      const full = file.webkitRelativePath || file.name;
      const rel = full.slice(full.indexOf('/') + 1);
      const kind = classifyFile(rel);
      if (!kind || !isPathIncluded(rel, opts)) continue;
      yield { path: rel, kind, size: file.size, lastModified: file.lastModified, read: () => file.text(), file };
    }
  }
}

/** Firefox/Safari drag-and-drop: the old FileSystemDirectoryEntry API. */
export class EntrySource implements ProjectSource {
  readonly origin = 'entry' as const;
  constructor(private readonly root: FileSystemDirectoryEntry) {}
  get name() {
    return this.root.name;
  }

  async *files(opts: ScanOptions, signal?: AbortSignal): AsyncIterable<ProjectFile> {
    const stack: { dir: FileSystemDirectoryEntry; rel: string }[] = [{ dir: this.root, rel: '' }];
    const pause = slicer();
    while (stack.length) {
      signal?.throwIfAborted();
      const { dir, rel } = stack.pop()!;
      for (const entry of await readAllEntries(dir)) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory) {
          if (shouldEnterDir(rel, entry.name, opts)) stack.push({ dir: entry as FileSystemDirectoryEntry, rel: childRel });
          continue;
        }
        await pause();
        const kind = classifyFile(childRel);
        if (!kind) continue;
        const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
        yield { path: childRel, kind, size: file.size, lastModified: file.lastModified, read: () => file.text(), file };
      }
    }
  }
}

/** readEntries returns results in batches (100 in Chrome); keep reading until it returns none. */
async function readAllEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) return all;
    all.push(...batch);
  }
}

export const supportsDirectoryPicker = (): boolean =>
  typeof window !== 'undefined' && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';

/** Opens the native folder picker (Chrome/Edge). Returns undefined when the user cancels. */
export async function pickDirectory(): Promise<HandleSource | undefined> {
  try {
    const handle = await (window as unknown as { showDirectoryPicker(o?: object): Promise<FileSystemDirectoryHandle> })
      .showDirectoryPicker({ id: 'codebuddy-project', mode: 'read' });
    return new HandleSource(handle);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined;
    throw e;
  }
}

/**
 * Turns a drop event into a source, preferring handles (re-scannable) over entries.
 * Must be called synchronously inside the drop handler: DataTransfer items stop working
 * once the event returns, so both APIs are queried before the first await.
 */
export async function sourceFromDrop(dt: DataTransfer): Promise<ProjectSource | undefined> {
  const item = [...dt.items].find((i) => i.kind === 'file');
  if (!item) return undefined;
  const withHandle = item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };
  const handlePromise = withHandle.getAsFileSystemHandle?.();
  const entry = item.webkitGetAsEntry?.();
  const handle = await handlePromise?.catch(() => null);
  if (handle?.kind === 'directory') return new HandleSource(handle as FileSystemDirectoryHandle);
  if (entry?.isDirectory) return new EntrySource(entry as FileSystemDirectoryEntry);
  return undefined;
}
