/// <reference lib="webworker" />
import { initTreeSitter, parserFor } from '@/core/parse/treeSitter';
import type { ParseRequest, ParseResponse, ProbeResult } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

async function handle(msg: ParseRequest): Promise<unknown> {
  switch (msg.type) {
    case 'init':
      await initTreeSitter(msg.bytes);
      return true;
    case 'probe':
      return msg.samples.map((s): ProbeResult => {
        try {
          const tree = parserFor(s.grammar).parse(s.source);
          if (!tree) throw new Error('parser returned no tree');
          const res = { grammar: s.grammar, ok: true, hasError: tree.rootNode.hasError, rootType: tree.rootNode.type };
          tree.delete();
          return res;
        } catch (e) {
          return { grammar: s.grammar, ok: false, hasError: true, rootType: '', error: String(e) };
        }
      });
  }
}

self.onmessage = async (ev: MessageEvent<ParseRequest>) => {
  const msg = ev.data;
  let reply: ParseResponse;
  try {
    reply = { id: msg.id, ok: true, result: await handle(msg) };
  } catch (e) {
    reply = { id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
