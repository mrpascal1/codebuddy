import { parserFor } from '@/core/parse/treeSitter';
import type { Stmt } from './ir';
import { kotlinToIr } from './kotlinIr';

/** Parses Kotlin source with tree-sitter (must be initialised) and returns the build-logic IR. */
export function parseKotlinToIr(src: string): Stmt[] {
  const tree = parserFor('kotlin').parse(src);
  if (!tree) throw new Error('tree-sitter returned no tree');
  try {
    return kotlinToIr(tree.rootNode);
  } finally {
    tree.delete();
  }
}
