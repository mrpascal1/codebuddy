import type { CsvTable } from '@/core/export/csv';
import { CATEGORY_LABEL as PROBLEM_CATEGORY_LABEL, cycleNodeLabel, problemCategory, type Insights } from '@/core/analysis/insights';
import type { Cycle } from '@/core/analysis/cycles';
import { buildLogicIds, edgeVisible, libraryUsage, type GraphFilter, type VariantChoices } from '@/core/graph/moduleGraph';
import { diVisibility } from '@/core/graph/diGraph';
import type { Diagnostic, ProjectModel } from '@/core/model';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, LEVEL_LABEL, METRIC_INFO, METRIC_ORDER } from '@/core/quality/levels';
import type { QualityReport, RowLevels } from '@/core/quality/metrics';
import { BINDING_KIND_LABEL, CONTAINER_LABEL } from '@/app/di/diStyle';

export type TableKey = 'module-metrics' | 'package-metrics' | 'classes' | 'problems' | 'cycles' | 'libraries' | 'di-bindings';

export const TABLE_ORDER: TableKey[] = ['module-metrics', 'package-metrics', 'classes', 'problems', 'cycles', 'libraries', 'di-bindings'];

export const TABLE_TITLE: Record<TableKey, string> = {
  'module-metrics': 'Module metrics',
  'package-metrics': 'Package metrics',
  classes: 'Classes (quality metrics and levels)',
  problems: 'Problems',
  cycles: 'Cycles',
  libraries: 'Libraries, per module',
  'di-bindings': 'DI bindings',
};

/** What the tables are made from: the same numbers the views show. */
export interface TableData {
  model: ProjectModel;
  insights: Insights;
  quality: QualityReport;
  levels: Map<number, RowLevels>;
  problems: Diagnostic[];
  filter: GraphFilter;
  choices: VariantChoices;
  modulePath: (id: string) => string;
}

const lvl = (l: number | undefined) => (l === undefined ? '' : LEVEL_LABEL[l as 0]);

function moduleMetrics(d: TableData): CsvTable {
  return {
    name: 'module-metrics.csv',
    title: TABLE_TITLE['module-metrics'],
    headers: ['Module', 'Module id', 'Fan-in', 'Fan-out', 'Instability', 'Depth', 'Affects', 'Libraries', 'Files', 'Lines', 'Classes'],
    rows: d.insights.metrics.modules.map((m) => [d.modulePath(m.id), m.id, m.fanIn, m.fanOut, m.instability, m.depth, m.dependents, m.libraries, m.files, m.lines, m.classes]),
  };
}

function packageMetrics(d: TableData): CsvTable {
  return {
    name: 'package-metrics.csv',
    title: TABLE_TITLE['package-metrics'],
    headers: ['Package', 'Module', 'Fan-in', 'Fan-out', 'Instability', 'Classes', 'Lines'],
    rows: d.insights.metrics.packages.map((p) => [p.package || '(default package)', d.modulePath(p.module), p.fanIn, p.fanOut, p.instability, p.classes, p.lines]),
  };
}

function classes(d: TableData): CsvTable {
  const files = d.model.code?.files ?? [];
  const byUnit = new Map(d.quality.rows.map((r) => [r.unit, r]));
  return {
    name: 'classes.csv',
    title: TABLE_TITLE.classes,
    headers: [
      'Class',
      'Fully-qualified name',
      'Outer class',
      'Kind',
      'Module',
      'Package',
      'File',
      'Line',
      'Overall level',
      ...ATTRIBUTE_ORDER.map((a) => `${ATTRIBUTE_LABEL[a]} level`),
      'Problematic',
      'Highly problematic',
      ...METRIC_ORDER.flatMap((k) => [`${METRIC_INFO[k].short}${k === 'rfc' ? ' (approx.)' : ''}`, `${METRIC_INFO[k].short} level`]),
      'DIT is a lower bound',
      'Ce',
      'CBO-lib',
    ],
    rows: d.quality.rows.map((r) => {
      const lv = d.levels.get(r.unit);
      const fqn = r.u.parent >= 0 ? `${r.cls.package ? `${r.cls.package}.` : ''}${r.u.name}` : r.cls.fqn;
      return [
        r.u.name,
        fqn,
        r.u.parent >= 0 ? byUnit.get(r.u.parent)?.u.name : '',
        r.u.kind,
        d.modulePath(r.cls.module),
        r.cls.package,
        files[r.cls.file]?.path,
        r.u.line,
        lvl(lv?.overall),
        ...ATTRIBUTE_ORDER.map((a) => lvl(lv?.attr[a])),
        lv?.problematic ?? false,
        lv?.highly ?? false,
        ...METRIC_ORDER.flatMap((k) => [r.m[k], lvl(lv?.metric[k])]),
        r.ditExt,
        r.ce,
        r.cboLib,
      ];
    }),
  };
}

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 } as const;

function problems(d: TableData): CsvTable {
  const sorted = [...d.problems].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return {
    name: 'problems.csv',
    title: TABLE_TITLE.problems,
    headers: ['Severity', 'Category', 'Code', 'Message', 'Modules', 'File', 'Line', 'Source text', 'Rule', 'Links'],
    rows: sorted.map((p) => [
      p.severity,
      PROBLEM_CATEGORY_LABEL[problemCategory(p)],
      p.code,
      p.message,
      (p.modules ?? []).map(d.modulePath).join('; '),
      p.evidence?.file,
      p.evidence?.line,
      p.evidence?.text,
      p.rule,
      (p.links ?? []).map((l) => l.label).join('; '),
    ]),
  };
}

function cycles(d: TableData): CsvTable {
  const rows: CsvTable['rows'] = [];
  const add = (level: string, list: Cycle[]) =>
    list.forEach((c, i) => {
      const name = (id: string) => cycleNodeLabel(d.model, c, id);
      rows.push([level, i + 1, c.nodes.length, c.nodes.map(name).join(' | '), c.example.map(name).join(' → '), c.weakest.map((e) => `${name(e.from)} → ${name(e.to)} (${e.count})`).join('; ')]);
    });
  add('module', d.insights.cycles.modules);
  add('package', d.insights.cycles.packages);
  add('class', d.insights.cycles.classes);
  return { name: 'cycles.csv', title: TABLE_TITLE.cycles, headers: ['Level', 'Cycle', 'Members', 'Member names', 'Example loop', 'Cheapest links to break (references)'], rows };
}

function libraries(d: TableData): CsvTable {
  const usage = libraryUsage(d.model);
  const hidden = d.filter.showBuildLogic ? new Set<string>() : buildLogicIds(d.model);
  const rows: CsvTable['rows'] = [];
  for (const lib of [...d.model.libraries].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const e of usage.get(lib.id) ?? []) {
      if (hidden.has(e.from) || !edgeVisible(e, d.filter, d.choices)) continue;
      rows.push([lib.id, lib.group, lib.name, e.version, lib.versions.join('; '), lib.versions.length > 1, lib.aliases.join('; '), d.modulePath(e.from), e.configuration, e.config.scope]);
    }
  }
  return { name: 'libraries.csv', title: TABLE_TITLE.libraries, headers: ['Library', 'Group', 'Name', 'Version here', 'All versions', 'Version conflict', 'Catalog aliases', 'Module', 'Configuration', 'Scope'], rows };
}

function diBindings(d: TableData): CsvTable {
  const di = d.model.di;
  const code = d.model.code;
  const headers = ['Framework', 'Role', 'Kind', 'Type', 'Qualifier', 'Scope', 'Multibinding', 'Container', 'Container kind', 'Module', 'Declared in', 'Member', 'File', 'Line', 'Needs', 'Needs with no provider', 'Injected into (times)'];
  if (!di || !code) return { name: 'di-bindings.csv', title: TABLE_TITLE['di-bindings'], headers, rows: [] };
  const visible = diVisibility(d.model, d.filter).bindings;
  const containers = new Map(di.containers.map((c) => [c.id, c]));
  const injected = new Map<number, number>();
  di.bindings.forEach((b, i) => {
    if (!visible.has(i)) return;
    for (const n of b.needs) for (const t of n.targets) injected.set(t, (injected.get(t) ?? 0) + 1);
  });
  const rows: CsvTable['rows'] = [];
  di.bindings.forEach((b, i) => {
    if (!visible.has(i)) return;
    const c = b.container ? containers.get(b.container) : undefined;
    const file = code.files[b.file];
    rows.push([
      b.frameworks.map((f) => (f === 'dagger' ? 'Dagger/Hilt' : 'Koin')).join('; '),
      b.role,
      BINDING_KIND_LABEL[b.kind],
      b.type,
      b.qualifier,
      b.scope,
      b.multibinding,
      c?.name,
      c ? CONTAINER_LABEL[c.kind] : '',
      file ? d.modulePath(file.module) : '',
      b.class !== undefined ? code.classes[b.class]?.fqn : '',
      b.member,
      file?.path,
      b.line,
      b.needs.length,
      b.needs.filter((n) => !n.targets.length && !n.builtin).length,
      b.role === 'provider' ? (injected.get(i) ?? 0) : undefined,
    ]);
  });
  return { name: 'di-bindings.csv', title: TABLE_TITLE['di-bindings'], headers, rows };
}

const BUILDERS: Record<TableKey, (d: TableData) => CsvTable> = {
  'module-metrics': moduleMetrics,
  'package-metrics': packageMetrics,
  classes,
  problems,
  cycles,
  libraries,
  'di-bindings': diBindings,
};

export function buildTable(key: TableKey, d: TableData): CsvTable {
  return BUILDERS[key](d);
}
