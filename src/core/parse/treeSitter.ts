import { Language, Parser } from 'web-tree-sitter';

/** Groovy build scripts use a focused tokenizer instead: the Groovy grammar mis-parsed 90% of real build.gradle files. */
export type GrammarId = 'java' | 'kotlin';

export interface GrammarBytes {
  runtime: Uint8Array;
  grammars: Partial<Record<GrammarId, Uint8Array>>;
}

let ready: Promise<void> | undefined;
const languages = new Map<GrammarId, Language>();
const parsers = new Map<GrammarId, Parser>();

/**
 * Initialises tree-sitter from in-memory bytes. No fetch is ever made, which is what makes
 * this work on file:// pages. Safe to call more than once.
 */
export async function initTreeSitter(bytes: GrammarBytes): Promise<void> {
  ready ??= Parser.init({ wasmBinary: bytes.runtime });
  await ready;
  for (const [id, data] of Object.entries(bytes.grammars) as [GrammarId, Uint8Array][]) {
    if (!languages.has(id)) languages.set(id, await Language.load(data));
  }
}

export function hasGrammar(id: GrammarId): boolean {
  return languages.has(id);
}

/** One reusable parser per grammar (parsers are not thread-safe, but each worker has its own). */
export function parserFor(id: GrammarId): Parser {
  let p = parsers.get(id);
  if (!p) {
    const lang = languages.get(id);
    if (!lang) throw new Error(`tree-sitter grammar not loaded: ${id}`);
    p = new Parser();
    p.setLanguage(lang);
    parsers.set(id, p);
  }
  return p;
}
