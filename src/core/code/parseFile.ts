import { parserFor } from '@/core/parse/treeSitter';
import { extractDi } from '@/core/di/extract';
import { extractFacts } from './extract';
import type { FileFacts, Lang } from './facts';

/** Parses one file and returns its facts; the syntax tree is freed before returning. */
export function parseFile(path: string, lang: Lang, source: string): FileFacts {
  const tree = parserFor(lang).parse(source);
  if (!tree) return emptyFacts(path, lang);
  try {
    const facts = extractFacts(path, lang, source, tree);
    try {
      const di = extractDi(lang, source, tree, facts.decls, facts.imports);
      if (di) facts.di = di;
    } catch {
      // DI facts are extra: a failure here keeps the code facts.
    }
    return facts;
  } catch {
    return emptyFacts(path, lang);
  } finally {
    tree.delete();
  }
}

function emptyFacts(path: string, lang: Lang): FileFacts {
  return { path, lang, package: '', imports: [], decls: [], refs: [], topLevel: [], lines: {}, loc: 0, hasErrors: true };
}

/** Kotlin and Java sources that hold classes; `.kts` scripts (Gradle or other) are left out of the code graph. */
export function codeLang(path: string, kind: string): Lang | undefined {
  if (kind === 'java') return 'java';
  if (kind === 'kotlin' && path.endsWith('.kt')) return 'kotlin';
  return undefined;
}
