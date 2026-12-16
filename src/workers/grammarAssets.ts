import { base64ToBytes } from '@/lib/base64';
import type { GrammarBytes, GrammarId } from '@/core/parse/treeSitter';

/**
 * Grammar and runtime wasm, embedded as base64 by the `?base64` Vite plugin.
 * Decoded once on the main thread and copied to each worker.
 */
let cached: Promise<GrammarBytes> | undefined;

export function loadGrammarBytes(): Promise<GrammarBytes> {
  cached ??= (async () => {
    const [runtime, java, kotlin] = await Promise.all([
      import('web-tree-sitter/web-tree-sitter.wasm?base64'),
      import('tree-sitter-java/tree-sitter-java.wasm?base64'),
      import('@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm?base64'),
    ]);
    const grammars: Record<GrammarId, Uint8Array> = {
      java: base64ToBytes(java.default),
      kotlin: base64ToBytes(kotlin.default),
    };
    return { runtime: base64ToBytes(runtime.default), grammars };
  })();
  return cached;
}
