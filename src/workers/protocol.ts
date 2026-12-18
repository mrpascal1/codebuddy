import type { AnalysisProgress } from '@/core/analyze';
import type { ArchRule, Insights, RuleResult } from '@/core/analysis/insights';
import type { FileFacts, Lang } from '@/core/code/facts';
import type { CodeModel } from '@/core/code/model';
import type { DiModel } from '@/core/di/model';
import type { GraphFilter } from '@/core/graph/moduleGraph';
import type { Diagnostic, ProjectModel } from '@/core/model';
import type { ClassRow, RowLevels } from '@/core/quality/metrics';
import type { Thresholds } from '@/core/quality/levels';
import type { Snapshot } from '@/core/snapshot';
import type { GrammarBytes, GrammarId } from '@/core/parse/treeSitter';
import type { FileKind } from '@/core/scan/ignore';

/**
 * A file the worker may ask for. Only metadata crosses to the worker: WebKit workers on file:// cannot read
 * any Blob (NotReadableError), so the main thread reads contents on request and transfers the bytes.
 */
export interface WorkerFile {
  path: string;
  kind: FileKind;
  size: number;
  lastModified: number;
}

/** Messages to the analysis worker. Every request carries an id; replies echo it. */
export type WorkerRequest =
  | { id: number; type: 'init'; bytes: GrammarBytes }
  | { id: number; type: 'probe'; samples: { grammar: GrammarId; source: string }[] }
  /** Read the build scripts; the worker keeps the Gradle model for the steps below. */
  | { id: number; type: 'analyze'; name: string; files: WorkerFile[] }
  /** Parse source files sent with their bytes (transferred), reply with their facts. */
  | { id: number; type: 'extract'; files: { path: string; lang: Lang; bytes: ArrayBuffer }[] }
  /** More parsed files for the next `resolve` (sent a batch at a time so no single message is large). */
  | { id: number; type: 'facts'; facts: FileFacts[] }
  /** Build the code graph from the facts received and check module dependencies against it. */
  | { id: number; type: 'resolve'; parseMs: number }
  /** Build the DI graph from those facts and the code graph. */
  | { id: number; type: 'di' }
  /** The finished analysis. The worker keeps the whole model afterwards, for `derive` and `save-snapshot`. */
  | { id: number; type: 'result' }
  /** The run's timings, once the page knows them (they go into saved snapshots). */
  | { id: number; type: 'stats'; stats: ProjectModel['stats'] }
  /** Read a saved analysis; the worker keeps its model like `result`. */
  | { id: number; type: 'load-snapshot'; text: string }
  /** Class metrics, levels, quality problems and rule results for the current filter, rules and thresholds. */
  | { id: number; type: 'derive'; filter: GraphFilter; rules: ArchRule[]; thresholds: Partial<Thresholds> }
  /** The kept model as snapshot JSON text. */
  | { id: number; type: 'save-snapshot'; filter: GraphFilter; rules: ArchRule[]; thresholds: Partial<Thresholds> };

/** `result`: what the page adds to the Gradle model it got from `analyze`. */
export interface AnalysisResult {
  code: CodeModel;
  di: DiModel;
  /** Diagnostics from linking the code (the Gradle ones came with `analyze`). */
  diagnostics: Diagnostic[];
  insights: Insights;
}

/** `load-snapshot` */
export interface SnapshotResult {
  snapshot: Snapshot;
  insights: Insights;
}

/** `derive`: class rows without their unit and class objects (the page links its own copies back in). */
export interface DerivedResult {
  rows: Omit<ClassRow, 'u' | 'cls'>[];
  /** Levels of each row, in the same order. */
  levels: RowLevels[];
  qualityIssues: Diagnostic[];
  ruleResults: RuleResult[];
}

/** Main thread's answer to a worker's file read: one entry per requested path, bytes or an error message. */
export type ReadReply = { type: 'read-reply'; readId: number; files: ({ bytes: ArrayBuffer } | { error: string })[] };

/** Everything the main thread posts to the worker. */
export type ToWorker = WorkerRequest | ReadReply;

export type ProbeResult = { grammar: GrammarId; ok: boolean; hasError: boolean; rootType: string; error?: string };

/**
 * Final replies carry `ok`; progress messages may arrive any number of times before it. Large arrays in a result
 * come first as `chunk` messages (see chunks.ts); the final reply says how many arrays to put back.
 */
export type WorkerResponse =
  | { id: number; ok: true; result: unknown; arrays: number }
  | { id: number; chunk: number; items: unknown[] }
  | { id: number; ok: false; error: string }
  | { id: number; progress: AnalysisProgress }
  /** The worker asks the main thread for file contents. */
  | { readId: number; paths: string[] };
