import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { NodeFsSource } from '@/core/fs/nodeSource';
import { analyzeGradle, type AnalysisFile } from '@/core/gradle/analyze';
import { parseKotlinToIr } from '@/core/gradle/kotlinParse';
import { initTreeSitter } from '@/core/parse/treeSitter';
import { DEFAULT_SCAN_OPTIONS } from '@/core/scan/ignore';

const require = createRequire(import.meta.url);
let ready: Promise<void> | undefined;

/** Loads tree-sitter in Node from the same wasm files the app inlines. */
export function initParsers(): Promise<void> {
  ready ??= initTreeSitter({
    runtime: readFileSync(require.resolve('web-tree-sitter/web-tree-sitter.wasm')),
    grammars: {
      java: readFileSync(require.resolve('tree-sitter-java/tree-sitter-java.wasm')),
      kotlin: readFileSync(require.resolve('@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm')),
    },
  });
  return ready;
}

export const fixturePath = (rel: string) => fileURLToPath(new URL(`../fixtures/${rel}`, import.meta.url));

/** Runs the Gradle analysis on a folder on disk. */
export async function analyzeFolder(dir: string) {
  await initParsers();
  const src = new NodeFsSource(dir);
  const files: AnalysisFile[] = [];
  const readers = new Map<string, () => Promise<string>>();
  for await (const f of src.files(DEFAULT_SCAN_OPTIONS)) {
    files.push({ path: f.path, kind: f.kind, size: f.size, lastModified: f.lastModified });
    readers.set(f.path, f.read);
  }
  return analyzeGradle({ name: src.name, files, read: (p) => readers.get(p)!(), parseKotlin: parseKotlinToIr });
}

/** Gradle analysis plus the code graph, parsed in-process (the app does the same in a worker pool). */
export async function analyzeFolderWithCode(dir: string) {
  const { parseFile, codeLang } = await import('@/core/code/parseFile');
  const { resolveCode } = await import('@/core/code/resolve');
  const model = await analyzeFolder(dir);
  const src = new NodeFsSource(dir);
  const facts = [];
  for await (const f of src.files(DEFAULT_SCAN_OPTIONS)) {
    const lang = codeLang(f.path, f.kind);
    if (lang) facts.push(parseFile(f.path, lang, await f.read()));
  }
  const { resolveDi } = await import('@/core/di/resolve');
  const { code, diagnostics } = resolveCode(model, facts);
  const di = resolveDi(model, facts, code);
  return { ...model, code, di, diagnostics: [...model.diagnostics, ...diagnostics] };
}
