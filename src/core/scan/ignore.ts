export interface ScanOptions {
  /** Include `build/generated/**` (KSP / kapt / Hilt output). Off by default. */
  includeGenerated: boolean;
}

export const DEFAULT_SCAN_OPTIONS: ScanOptions = { includeGenerated: false };

/** Directories never worth reading, at any depth. */
const ALWAYS_SKIP = new Set([
  '.git', '.gradle', '.idea', '.kotlin', '.cxx', '.externalNativeBuild', '.fleet', '.vscode',
  'node_modules', 'captures', '.DS_Store',
]);

/**
 * Decides whether to descend into a directory. `relDir` is the path from the project root
 * using `/`, without leading or trailing slash ('' for the root).
 */
export function shouldEnterDir(relDir: string, name: string, opts: ScanOptions): boolean {
  if (ALWAYS_SKIP.has(name)) return false;
  const parts = relDir === '' ? [] : relDir.split('/');
  const buildIdx = parts.indexOf('build');
  if (name === 'build' && buildIdx === -1) {
    // Gradle output folder. With generated code on we still enter, to reach build/generated.
    return opts.includeGenerated;
  }
  if (buildIdx !== -1) {
    // Inside some build/: only build/generated/** is allowed, and only when opted in.
    const next = buildIdx + 1 < parts.length ? parts[buildIdx + 1] : name;
    return opts.includeGenerated && next === 'generated';
  }
  return true;
}

export type FileKind = 'kotlin' | 'java' | 'gradle-kts' | 'gradle-groovy' | 'version-catalog' | 'properties' | 'manifest';

/** Classifies a file by name; returns undefined for files the analysis never reads. */
export function classifyFile(relPath: string): FileKind | undefined {
  const name = relPath.slice(relPath.lastIndexOf('/') + 1);
  if (name.endsWith('.gradle.kts')) return 'gradle-kts';
  if (name.endsWith('.gradle')) return 'gradle-groovy';
  if (name.endsWith('.kt') || name.endsWith('.kts')) return 'kotlin';
  if (name.endsWith('.java')) return 'java';
  if (name.endsWith('.versions.toml')) return 'version-catalog';
  if (name === 'gradle.properties') return 'properties';
  if (name === 'AndroidManifest.xml') return 'manifest';
  return undefined;
}

/** True when every directory segment of `relPath` passes `shouldEnterDir`. */
export function isPathIncluded(relPath: string, opts: ScanOptions): boolean {
  const parts = relPath.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (!shouldEnterDir(parts.slice(0, i).join('/'), parts[i]!, opts)) return false;
  }
  return true;
}
