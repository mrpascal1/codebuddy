import type { FileKind, ScanOptions } from '@/core/scan/ignore';

/** One source file found in the project, path relative to the project root with `/`. */
export interface ProjectFile {
  path: string;
  kind: FileKind;
  size: number;
  lastModified: number;
  read(): Promise<string>;
  /** The browser File, handed to workers without copying. Absent for the Node source used by tests. */
  file?: Blob;
}

/** A project folder, however it was opened. */
export interface ProjectSource {
  /** Folder name (browsers never reveal the absolute path). */
  readonly name: string;
  /** How the folder was opened; 'handle' sources can be re-scanned without picking again. */
  readonly origin: 'handle' | 'file-list' | 'entry' | 'node';
  /** Lists files the analysis can use, skipping ignored directories. */
  files(opts: ScanOptions, signal?: AbortSignal): AsyncIterable<ProjectFile>;
}
