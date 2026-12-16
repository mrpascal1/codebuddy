import type { GrammarBytes, GrammarId } from '@/core/parse/treeSitter';

/** Messages to and from the parse worker. Every request carries an id; the reply echoes it. */
export type ParseRequest =
  | { id: number; type: 'init'; bytes: GrammarBytes }
  | { id: number; type: 'probe'; samples: { grammar: GrammarId; source: string }[] };

export type ProbeResult = { grammar: GrammarId; ok: boolean; hasError: boolean; rootType: string; error?: string };

export type ParseResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };
