import { setInsights, type ArchRule, type RuleResult } from '@/core/analysis/insights';
import { slicer } from '@/core/fs/slice';
import type { GraphFilter } from '@/core/graph/moduleGraph';
import type { Diagnostic, ProjectModel } from '@/core/model';
import type { Thresholds } from '@/core/quality/levels';
import type { ClassRow, QualityReport, RowLevels } from '@/core/quality/metrics';
import type { Snapshot } from '@/core/snapshot';
import { AnalysisWorkerClient } from '@/workers/client';
import type { DerivedResult, SnapshotResult } from '@/workers/protocol';

/** What the workspace shows that depends on the filter, rules and thresholds (worked out in the worker). */
export interface Derived {
  quality: QualityReport;
  levels: Map<number, RowLevels>;
  qualityIssues: Diagnostic[];
  ruleResults: RuleResult[];
}

/**
 * The worker that holds an open analysis. Class metrics, quality checks and rules are worked out there, so the page
 * stays responsive on large projects; saving a snapshot is done there too. One per open workspace; dispose it when
 * the workspace closes.
 */
export class AnalysisSession {
  constructor(
    private readonly worker: AnalysisWorkerClient,
    readonly model: ProjectModel,
  ) {}

  /** Opens snapshot text in a new worker (parsing a large file there instead of on the page). */
  static async openSnapshot(text: string): Promise<{ snapshot: Snapshot; session: AnalysisSession }> {
    const worker = new AnalysisWorkerClient();
    try {
      const { snapshot, insights } = await worker.request<SnapshotResult>({ type: 'load-snapshot', text });
      setInsights(snapshot.model, insights);
      return { snapshot, session: new AnalysisSession(worker, snapshot.model) };
    } catch (e) {
      worker.terminate();
      throw e;
    }
  }

  async derive(filter: GraphFilter, rules: ArchRule[], thresholds: Partial<Thresholds>): Promise<Derived> {
    const r = await this.worker.request<DerivedResult>({ type: 'derive', filter, rules, thresholds });
    const units = this.model.code?.quality ?? [];
    const classes = this.model.code?.classes ?? [];
    const byUnit = new Map<number, ClassRow>();
    const levels = new Map<number, RowLevels>();
    const rows = r.rows as ClassRow[];
    const pause = slicer();
    for (let i = 0; i < rows.length; i++) {
      if (i % 1000 === 0) await pause();
      const row = rows[i]!;
      row.u = units[row.unit]!;
      row.cls = classes[row.u.cls]!;
      byUnit.set(row.unit, row);
      levels.set(row.unit, r.levels[i]!);
    }
    return { quality: { rows, byUnit }, levels, qualityIssues: r.qualityIssues, ruleResults: r.ruleResults };
  }

  saveSnapshot(filter: GraphFilter, rules: ArchRule[], thresholds: Partial<Thresholds>): Promise<string> {
    return this.worker.request<string>({ type: 'save-snapshot', filter, rules, thresholds });
  }

  dispose(): void {
    this.worker.terminate();
  }
}
