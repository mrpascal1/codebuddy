import { supportsDirectoryPicker } from '@/core/fs/browserSources';
import { loadGrammarBytes } from '@/workers/grammarAssets';
import { AnalysisWorkerClient } from '@/workers/client';
import type { ProbeResult } from '@/workers/protocol';
import { elkLayout } from '@/app/graph/elkLayout';

export type CheckId = 'folder-picker' | 'folder-upload' | 'worker' | 'parser-java' | 'parser-kotlin' | 'layout';
export type CheckStatus = 'pass' | 'fail' | 'unavailable';

export interface CheckResult {
  id: CheckId;
  label: string;
  status: CheckStatus;
  detail: string;
  ms?: number;
}

const SAMPLES = [
  { grammar: 'java', source: 'package a; import b.C; class A extends C { @javax.inject.Inject A(D d) {} }' },
  { grammar: 'kotlin', source: 'package a\nimport b.C\nclass A @Inject constructor(val d: D) : C()\nval m = module { single { A(get()) } }' },
] as const;

/**
 * Checks every browser capability CodeBuddy relies on. Runs in the page that the user
 * actually opened, so it proves file:// behaviour, not a dev server's.
 */
export async function runSelfCheck(): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const picker = supportsDirectoryPicker();
  results.push({
    id: 'folder-picker',
    label: 'Folder picker',
    status: picker ? 'pass' : 'unavailable',
    detail: picker ? 'File System Access API available; folders can be re-scanned.' : 'Not offered by this browser; folder upload is used instead.',
  });
  const upload = typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype;
  results.push({
    id: 'folder-upload',
    label: 'Folder upload',
    status: upload ? 'pass' : 'fail',
    detail: upload ? 'Folder upload and drag-and-drop available.' : 'This browser cannot open folders.',
  });

  let t = performance.now();
  const client = new AnalysisWorkerClient();
  try {
    const bytes = await loadGrammarBytes();
    await client.request({ type: 'init', bytes });
    results.push({ id: 'worker', label: 'Background parser', status: 'pass', detail: 'Worker started and tree-sitter loaded.', ms: performance.now() - t });
    t = performance.now();
    const probes = await client.request<ProbeResult[]>({ type: 'probe', samples: [...SAMPLES] });
    const ms = performance.now() - t;
    for (const p of probes) {
      results.push({
        id: `parser-${p.grammar}` as CheckId,
        label: `${p.grammar[0]!.toUpperCase()}${p.grammar.slice(1)} grammar`,
        status: p.ok ? 'pass' : 'fail',
        detail: p.ok ? `Parsed sample (${p.rootType}${p.hasError ? ', with syntax errors' : ''}).` : (p.error ?? 'failed'),
        ms,
      });
    }
  } catch (e) {
    results.push({ id: 'worker', label: 'Background parser', status: 'fail', detail: String(e), ms: performance.now() - t });
  } finally {
    client.terminate();
  }

  t = performance.now();
  try {
    const out = await elkLayout({
      id: 'root',
      layoutOptions: { 'elk.algorithm': 'layered' },
      children: [{ id: 'a', width: 40, height: 20 }, { id: 'b', width: 40, height: 20 }],
      edges: [{ id: 'e', sources: ['a'], targets: ['b'] }],
    });
    const placed = out.children?.every((c) => typeof c.x === 'number') ?? false;
    results.push({ id: 'layout', label: 'Graph layout', status: placed ? 'pass' : 'fail', detail: placed ? 'ELK layout worker responded.' : 'ELK returned no positions.', ms: performance.now() - t });
  } catch (e) {
    results.push({ id: 'layout', label: 'Graph layout', status: 'fail', detail: String(e), ms: performance.now() - t });
  }
  return results;
}
