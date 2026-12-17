import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { allProblems, problemCategory } from '@/core/analysis/insights';
import { DEFAULT_FILTER, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { boundsError, DEFAULT_THRESHOLDS, levelOf, overridesOf, parseThresholds, withOverrides } from '@/core/quality/levels';
import { classQuality, hasQuality, qualityProblems, rowLevels, weightedLevel, type ClassRow } from '@/core/quality/metrics';
import { createSnapshot, parseSnapshot, SNAPSHOT_VERSION } from '@/core/snapshot';
import { analyzeFolderWithCode, fixturePath } from '../helpers/analyze';

/** The app's model: the analysis plus the timing the app adds. */
async function analyze(dir: string): Promise<ProjectModel> {
  const m = await analyzeFolderWithCode(dir);
  return { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
}

const WITH_TESTS: GraphFilter = { ...DEFAULT_FILTER, scopes: ['main', 'test'] };

describe('levels', () => {
  it('moves up a level at each boundary', () => {
    const b = DEFAULT_THRESHOLDS.loc; // 60 / 150 / 300 / 600
    expect([0, 59, 60, 149, 150, 300, 599, 600, 10_000].map((v) => levelOf(v, b))).toEqual([0, 0, 1, 1, 2, 3, 3, 4, 4]);
    expect(levelOf(undefined, b)).toBeUndefined();
  });

  it('checks edited boundaries and keeps only the changed ones', () => {
    expect(boundsError([1, 2, 3, 4])).toBeUndefined();
    expect(boundsError([1, 2, 2, 4])).toBeTruthy();
    expect(boundsError([-1, 2, 3, 4])).toBeTruthy();
    expect(boundsError([1, 2, 3])).toBeTruthy();
    expect(boundsError([1, Number.NaN, 3, 4])).toBeTruthy();
    const t = withOverrides({ cbo: [1, 2, 3, 4] });
    expect(t.cbo).toEqual([1, 2, 3, 4]);
    expect(t.loc).toEqual(DEFAULT_THRESHOLDS.loc);
    expect(overridesOf(t)).toEqual({ cbo: [1, 2, 3, 4] });
    expect(parseThresholds({ cbo: [1, 2, 3, 4] })).toEqual({ thresholds: { cbo: [1, 2, 3, 4] }, errors: [] });
    expect(parseThresholds({ cbo: [4, 3, 2, 1] }).errors).not.toEqual([]);
    // Unknown metrics (from a newer version) are skipped, not refused.
    expect(parseThresholds({ nope: [1, 2, 3, 4] })).toEqual({ thresholds: {}, errors: [] });
  });

  it('weights container levels by lines of code', () => {
    expect(weightedLevel([{ loc: 900, level: 0 }, { loc: 100, level: 4 }])).toBe(0);
    expect(weightedLevel([{ loc: 100, level: 0 }, { loc: 900, level: 4 }])).toBe(4);
    expect(weightedLevel([{ loc: 10, level: undefined }])).toBeUndefined();
  });
});

describe('class quality of a two-module project', () => {
  let model: ProjectModel;
  let rows: Map<string, ClassRow>;
  beforeAll(async () => {
    model = await analyze(fixturePath('synthetic/quality'));
    rows = new Map(classQuality(model, DEFAULT_FILTER).rows.map((r) => [r.u.name, r]));
  });
  const row = (name: string) => {
    const r = rows.get(name);
    expect(r, name).toBeDefined();
    return r!;
  };

  it('measures every production class, nested ones included', () => {
    expect(hasQuality(model)).toBe(true);
    expect(rows.size).toBe(16 + 7 + 3); // Dep1..16; Base, Mid, Leaf, Shape, Square, Circle, Names; God, Screen, Screen.Row
    expect(rows.has('GodTest')).toBe(false);
    expect(row('Screen.Row').u.parent).toBe(row('Screen').unit);
  });

  it('counts coupling between classes without inheritance', () => {
    // God uses Dep1..16; Screen uses Leaf and (through its nested Row) Dep1.
    expect(row('God')).toMatchObject({ ce: 16, m: { cbo: 16, ca: 0 } });
    expect(row('Dep1').m).toMatchObject({ ca: 2, cbo: 2 });
    expect(row('Dep2').m).toMatchObject({ ca: 1, cbo: 1 });
    // Only Leaf extends Mid: that's inheritance, not coupling.
    expect(row('Mid').m).toMatchObject({ ca: 0, cbo: 0 });
    expect(row('Leaf').m).toMatchObject({ ca: 1, cbo: 1 });
    // A nested class has its own outgoing coupling and no afferent coupling.
    expect(row('Screen.Row')).toMatchObject({ ce: 1, m: { cbo: 1, ca: undefined } });
    expect(row('Names').cboLib).toBe(1);
  });

  it('follows inheritance for depth and children', () => {
    expect(['Base', 'Mid', 'Leaf'].map((n) => row(n).m.dit)).toEqual([0, 1, 2]);
    expect(['Base', 'Mid', 'Leaf'].map((n) => row(n).m.noc)).toEqual([1, 1, 0]);
    expect(row('Shape').m.noc).toBe(2);
    expect(row('Shape').m.lcom4).toBeUndefined();
    // ArrayList is outside the project, so the depth is a lower bound.
    expect(row('Names')).toMatchObject({ ditExt: true, m: { dit: 1 } });
  });

  it('levels the deliberately bad class as highly problematic', () => {
    const god = row('God');
    expect(god.m).toMatchObject({ nom: 16, nof: 16, wmc: 48, maxCc: 3, rfc: 17, lcom4: 16 });
    const lv = rowLevels(god, DEFAULT_THRESHOLDS);
    expect(lv.attr).toMatchObject({ coupling: 3, complexity: 3, cohesion: 4 });
    expect(lv).toMatchObject({ overall: 4, problematic: true, highly: true });
    expect(rowLevels(row('Leaf'), DEFAULT_THRESHOLDS)).toMatchObject({ overall: 1, problematic: false, highly: false });
    // Raising the bar removes it.
    expect(rowLevels(god, withOverrides({ cbo: [20, 30, 40, 50] })).highly).toBe(false);
  });

  it('follows the scope filter', () => {
    const all = new Map(classQuality(model, WITH_TESTS).rows.map((r) => [r.u.name, r]));
    expect(all.has('GodTest')).toBe(true);
    expect(all.get('God')!.m.ca).toBe(1);
  });

  it('reports highly problematic classes in Problems', () => {
    const issues = qualityProblems(model, DEFAULT_THRESHOLDS);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'highly-problematic-class', severity: 'warning', modules: [':app'] });
    expect(issues[0]!.links).toEqual([{ view: 'quality', id: String(row('God').unit), label: 'God' }]);
    expect(issues[0]!.evidence?.file).toBe('app/src/main/java/com/ex/app/God.java');
    expect(problemCategory(issues[0]!)).toBe('quality');
    expect(allProblems(model, [], issues).filter((d) => d.code === 'highly-problematic-class')).toHaveLength(1);
    expect(qualityProblems(model, withOverrides({ lcom4: [50, 60, 70, 80] }))).toEqual([]);
  });

  it('keeps metrics and edited thresholds in the snapshot, and still opens older files', () => {
    const thresholds = { cbo: [1, 2, 3, 4] as const };
    const text = JSON.stringify(createSnapshot(model, { filter: DEFAULT_FILTER, rules: [], thresholds }));
    const back = parseSnapshot(text);
    expect(back.version).toBe(SNAPSHOT_VERSION);
    expect(SNAPSHOT_VERSION).toBe(5);
    expect(back.settings.thresholds).toEqual(thresholds);
    expect(back.model.code!.quality).toEqual(model.code!.quality);
    expect(classQuality(back.model, DEFAULT_FILTER).rows).toHaveLength(rows.size);

    const v4 = JSON.parse(text);
    v4.version = 4;
    delete v4.settings.thresholds;
    delete v4.model.code.quality;
    const old = parseSnapshot(JSON.stringify(v4));
    expect(old.settings.thresholds).toEqual({});
    expect(hasQuality(old.model)).toBe(false);
    expect(classQuality(old.model, DEFAULT_FILTER).rows).toEqual([]);

    const broken = JSON.parse(text);
    broken.settings.thresholds = { cbo: [4, 3, 2, 1] };
    expect(() => parseSnapshot(JSON.stringify(broken))).toThrow();
  });
});

const NIA = fixturePath('oss/nowinandroid');
const ANTENNAPOD = fixturePath('oss/antennapod');

describe.skipIf(!existsSync(NIA) || !existsSync(ANTENNAPOD))('class quality on real projects', () => {
  for (const [name, dir] of [
    ['Now in Android', NIA],
    ['AntennaPod', ANTENNAPOD],
  ] as const) {
    it(`gives every ${name} class finite metrics`, async () => {
      const model = await analyze(dir);
      const report = classQuality(model, DEFAULT_FILTER);
      expect(report.rows.length).toBeGreaterThan(300);
      for (const r of report.rows) {
        for (const [k, v] of Object.entries(r.m)) if (v !== undefined) expect(Number.isFinite(v) && v >= 0, `${r.u.name} ${k}=${v}`).toBe(true);
        expect(r.u.endLine).toBeGreaterThanOrEqual(r.u.line);
        expect(r.u.wmc).toBeGreaterThanOrEqual(r.u.methods.length ? r.u.maxCc : 0);
      }
    }, 120_000);
  }

  it('spots the classes AntennaPod is known for', async () => {
    const model = await analyze(ANTENNAPOD);
    const report = classQuality(model, DEFAULT_FILTER);
    const pod = report.rows.find((r) => r.u.name === 'PodDBAdapter')!;
    expect(pod).toBeDefined();
    expect(pod.u.loc).toBeGreaterThan(1000);
    expect(rowLevels(pod, DEFAULT_THRESHOLDS).highly).toBe(true);
    expect(qualityProblems(model, DEFAULT_THRESHOLDS).some((d) => d.message.startsWith('PodDBAdapter '))).toBe(true);
  }, 120_000);
});
