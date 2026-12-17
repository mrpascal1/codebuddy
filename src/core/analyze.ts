import { analyzeGradle, type AnalysisFile } from './gradle/analyze';
import type { Stmt } from './gradle/ir';
import type { ProjectModel } from './model';

export type StageId = 'read' | 'gradle' | 'parse' | 'resolve' | 'di' | 'model';

export interface AnalysisProgress {
  stage: StageId;
  done: number;
  total: number;
}

export interface ProjectInput {
  name: string;
  files: AnalysisFile[];
  read(path: string): Promise<string>;
  parseKotlin(src: string): Stmt[];
  onProgress?(p: AnalysisProgress): void;
  signal?: AbortSignal;
}

/** Runs every analysis stage available so far and returns the project model. */
export async function analyzeProject(input: ProjectInput): Promise<ProjectModel> {
  const t0 = performance.now();
  const gradle = await analyzeGradle({
    name: input.name,
    files: input.files,
    read: input.read,
    parseKotlin: input.parseKotlin,
    signal: input.signal,
    onProgress: (done, total) => input.onProgress?.({ stage: 'gradle', done, total }),
  });
  input.onProgress?.({ stage: 'model', done: 1, total: 1 });
  const files: Record<string, number> = {};
  for (const f of input.files) files[f.kind] = (files[f.kind] ?? 0) + 1;
  return { ...gradle, stats: { files, buildFilesRead: gradle.stats.buildFilesRead, ms: Math.round(performance.now() - t0) } };
}
