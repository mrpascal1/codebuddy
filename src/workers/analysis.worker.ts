/// <reference lib="webworker" />
import { analyzeProject } from '@/core/analyze';
import { evaluateRules, insightsOf } from '@/core/analysis/insights';
import { parseFile } from '@/core/code/parseFile';
import type { FileFacts } from '@/core/code/facts';
import type { CodeModel } from '@/core/code/model';
import { resolveCode } from '@/core/code/resolve';
import type { DiModel } from '@/core/di/model';
import { resolveDi } from '@/core/di/resolve';
import type { Diagnostic, ProjectModel } from '@/core/model';
import { parseKotlinToIr } from '@/core/gradle/kotlinParse';
import { initTreeSitter, parserFor } from '@/core/parse/treeSitter';
import { withOverrides } from '@/core/quality/levels';
import { classQuality, qualityProblems, rowLevels } from '@/core/quality/metrics';
import { createSnapshot, parseSnapshot } from '@/core/snapshot';
import { CHUNK_ITEMS, splitLarge } from './chunks';
import type { AnalysisResult, DerivedResult, ProbeResult, ReadReply, SnapshotResult, ToWorker, WorkerRequest, WorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const decoder = new TextDecoder();
let nextReadId = 1;
const reads = new Map<number, { resolve: (r: ReadReply['files']) => void }>();

/** The run in progress: the Gradle model, then the facts, code and DI graphs as each step finishes. */
let run: { model?: ProjectModel; facts: FileFacts[]; code?: CodeModel; diagnostics?: Diagnostic[]; di?: DiModel } = { facts: [] };
/** The finished model, kept for the workspace's later requests. */
let kept: ProjectModel | undefined;
/** Last derived parts, so changing one input doesn't redo the others. */
const memo: { filter?: string; quality?: ReturnType<typeof classQuality>; thresholds?: string; issues?: Diagnostic[]; rules?: string; ruleResults?: DerivedResult['ruleResults'] } = {};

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

function keep(model: ProjectModel) {
  kept = model;
  for (const k of Object.keys(memo) as (keyof typeof memo)[]) delete memo[k];
}

function need(): ProjectModel {
  if (!kept) throw new Error('No analysis is loaded in this worker');
  return kept;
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
    case 'facts':
      for (const f of msg.facts) run.facts.push(f);
      return true;
    case 'resolve': {
      if (!run.model) throw new Error('No Gradle model to link the code to');
      // Same order on every run, whatever order the parse pool finished in.
      run.facts.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const out = resolveCode(run.model, run.facts, msg.parseMs);
      run.code = out.code;
      run.diagnostics = out.diagnostics;
      return true;
    }
    case 'di': {
      if (!run.model || !run.code) throw new Error('No code graph to build the DI graph from');
      run.di = resolveDi(run.model, run.facts, run.code);
      return true;
    }
    case 'result': {
      const { model, code, di, diagnostics } = run;
      if (!model || !code || !di || !diagnostics) throw new Error('The analysis is not finished');
      run = { facts: [] };
      // The page builds the same object from the Gradle model it already has plus this result.
      const whole: ProjectModel = { ...model, code, di, diagnostics: [...model.diagnostics, ...diagnostics] };
      keep(whole);
      return { code, di, diagnostics, insights: insightsOf(whole) } satisfies AnalysisResult;
    }
    case 'stats':
      if (kept) kept.stats = msg.stats;
      return true;
    case 'load-snapshot': {
      const snapshot = parseSnapshot(msg.text);
      keep(snapshot.model);
      return { snapshot, insights: insightsOf(snapshot.model) } satisfies SnapshotResult;
    }
    case 'derive': {
      const model = need();
      const fKey = JSON.stringify(msg.filter);
      if (memo.filter !== fKey || !memo.quality) {
        memo.quality = classQuality(model, msg.filter);
        memo.filter = fKey;
      }
      const tKey = JSON.stringify(msg.thresholds);
      if (memo.thresholds !== tKey || !memo.issues) {
        memo.issues = qualityProblems(model, withOverrides(msg.thresholds));
        memo.thresholds = tKey;
      }
      const rKey = JSON.stringify(msg.rules);
      if (memo.rules !== rKey || !memo.ruleResults) {
        memo.ruleResults = evaluateRules(model, msg.rules);
        memo.rules = rKey;
      }
      const limits = withOverrides(msg.thresholds);
      const rows = memo.quality.rows;
      return {
        rows: rows.map(({ u: _u, cls: _cls, ...rest }) => rest),
        levels: rows.map((r) => rowLevels(r, limits)),
        qualityIssues: memo.issues,
        ruleResults: memo.ruleResults,
      } satisfies DerivedResult;
    }
    case 'save-snapshot':
      return JSON.stringify(createSnapshot(need(), { filter: msg.filter, rules: msg.rules, thresholds: msg.thresholds }), null, 1);
    case 'analyze': {
      let last = 0;
      run = { facts: [] };
      run.model = await analyzeProject({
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
      return run.model;
    }
  }
}

/** Sends a result, its large arrays first in pieces (see chunks.ts). */
function reply(id: number, result: unknown) {
  const { skeleton, arrays } = splitLarge(result);
  arrays.forEach((a, chunk) => {
    for (let i = 0; i < a.length; i += CHUNK_ITEMS) self.postMessage({ id, chunk, items: a.slice(i, i + CHUNK_ITEMS) } satisfies WorkerResponse);
  });
  self.postMessage({ id, ok: true, result: skeleton, arrays: arrays.length } satisfies WorkerResponse);
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if ('type' in msg && msg.type === 'read-reply') {
    reads.get(msg.readId)?.resolve(msg.files);
    reads.delete(msg.readId);
    return;
  }
  let result: unknown;
  try {
    result = await handle(msg);
  } catch (e) {
    self.postMessage({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies WorkerResponse);
    return;
  }
  reply(msg.id, result);
};
