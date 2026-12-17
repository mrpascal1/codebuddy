/// <reference lib="webworker" />
import { analyzeProject } from '@/core/analyze';
import { parseFile } from '@/core/code/parseFile';
import type { FileFacts } from '@/core/code/facts';
import type { CodeModel } from '@/core/code/model';
import { resolveCode } from '@/core/code/resolve';
import { resolveDi } from '@/core/di/resolve';
import type { ProjectModel } from '@/core/model';
import { parseKotlinToIr } from '@/core/gradle/kotlinParse';
import { initTreeSitter, parserFor } from '@/core/parse/treeSitter';
import type { ProbeResult, ReadReply, ToWorker, WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const decoder = new TextDecoder();
let nextReadId = 1;
const reads = new Map<number, { resolve: (r: ReadReply['files']) => void }>();
/** Inputs of the last `resolve`, for the `di` request that follows it. */
let lastResolve: { model: ProjectModel; facts: FileFacts[]; code: CodeModel } | undefined;

/** Asks the main thread for file contents (see WorkerFile for why the worker cannot read them itself). */
function readFiles(paths: string[]): Promise<ReadReply['files']> {
  const readId = nextReadId++;
  return new Promise((resolve) => {
    reads.set(readId, { resolve });
    self.postMessage({ readId, paths } satisfies WorkerResponse);
  });
}

async function readText(path: string): Promise<string> {
  const [r] = await readFiles([path]);
  if (!r || 'error' in r) throw new Error(`Could not read ${path}: ${r ? r.error : 'no reply'}`);
  return decoder.decode(r.bytes);
}

async function handle(msg: WorkerRequest): Promise<unknown> {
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
    case 'extract':
      return msg.files.map((f) => parseFile(f.path, f.lang, decoder.decode(f.bytes)));
    case 'resolve': {
      const out = resolveCode(msg.model, msg.facts, msg.parseMs);
      lastResolve = { model: msg.model, facts: msg.facts, code: out.code };
      return out;
    }
    case 'di': {
      if (!lastResolve) throw new Error('No code graph to build the DI graph from');
      const { model, facts, code } = lastResolve;
      lastResolve = undefined;
      return resolveDi(model, facts, code);
    }
    case 'analyze': {
      let last = 0;
      return analyzeProject({
        name: msg.name,
        files: msg.files,
        read: readText,
        parseKotlin: parseKotlinToIr,
        onProgress: (progress) => {
          // Throttle: at most ~20 progress messages a second, plus the last one.
          const now = performance.now();
          if (now - last < 50 && progress.done < progress.total) return;
          last = now;
          self.postMessage({ id: msg.id, progress } satisfies WorkerResponse);
        },
      });
    }
  }
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if ('type' in msg && msg.type === 'read-reply') {
    reads.get(msg.readId)?.resolve(msg.files);
    reads.delete(msg.readId);
    return;
  }
  let reply: WorkerResponse;
  try {
    reply = { id: msg.id, ok: true, result: await handle(msg) };
  } catch (e) {
    reply = { id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(reply);
};
