import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { ArchRule, RuleResult } from '@/core/analysis/insights';
import type { GraphFilter } from '@/core/graph/moduleGraph';
import type { Diagnostic } from '@/core/model';
import type { Thresholds } from '@/core/quality/levels';
import type { QualityReport, RowLevels } from '@/core/quality/metrics';
import type { AnalysisSession, Derived } from '@/app/analysis/session';

export interface DerivedState extends Derived {
  /** The first answer has arrived. */
  ready: boolean;
  /** A newer answer is on its way; the values shown are the previous ones. */
  updating: boolean;
}

const EMPTY: Derived = {
  quality: { rows: [], byUnit: new Map() } satisfies QualityReport,
  levels: new Map<number, RowLevels>(),
  qualityIssues: [] as Diagnostic[],
  ruleResults: [] as RuleResult[],
};

/** Class metrics, levels, quality problems and rule results, worked out in the session worker. */
export function useDerived(session: AnalysisSession, filter: GraphFilter, rules: ArchRule[], thresholds: Partial<Thresholds>): DerivedState {
  const [value, setValue] = useState<Derived | undefined>(undefined);
  const [updating, setUpdating] = useState(true);
  useEffect(() => {
    let live = true;
    setUpdating(true);
    session.derive(filter, rules, thresholds).then(
      (v) => {
        if (!live) return;
        setValue(v);
        setUpdating(false);
      },
      (e: unknown) => {
        if (!live) return;
        setUpdating(false);
        toast.error('Could not update class metrics and rules', { description: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [session, filter, rules, thresholds]);
  return { ...(value ?? EMPTY), ready: value !== undefined, updating };
}
