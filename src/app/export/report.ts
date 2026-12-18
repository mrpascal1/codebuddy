import { CATEGORY_LABEL, CATEGORY_ORDER, cycleNodeLabel, problemCategory } from '@/core/analysis/insights';
import type { Cycle } from '@/core/analysis/cycles';
import { xml } from '@/core/export/svg';
import { fileVisible, visibleClasses } from '@/core/graph/codeGraph';
import { buildLogicIds, edgeVisible, libraryUsage } from '@/core/graph/moduleGraph';
import { diVisibility } from '@/core/graph/diGraph';
import type { Diagnostic, Severity } from '@/core/model';
import { ATTRIBUTE_LABEL, ATTRIBUTE_ORDER, LEVEL_LABEL, LEVELS, type Attribute, type Level } from '@/core/quality/levels';
import { LIGHT_TOKENS, levelColor, levelInk } from '@/app/graph/palette';
import { CONTAINER_LABEL } from '@/app/di/diStyle';
import type { TableData } from './tables';

/** Each report table shows at most this many rows (worst first); the CSV export has them all. */
export const REPORT_ROW_CAP = 500;

export interface ReportData extends TableData {
  /** The whole module graph under the current filter, as an SVG document. */
  moduleGraphSvg?: string;
  /** e.g. "Production code · all flavors · all build types". */
  filterText: string;
  appVersion: string;
  exportedAt: Date;
  /** Quality levels use edited thresholds. */
  editedThresholds: boolean;
}

const T = LIGHT_TOKENS;
const n = (v: number | undefined) => (v === undefined ? '–' : v.toLocaleString('en-US'));
const f2 = (v: number | undefined) => (v === undefined ? '–' : v.toFixed(2));
const SEVERITY_LABEL: Record<Severity, string> = { error: 'Error', warning: 'Warning', info: 'Note' };
const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

const CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: ${T['--background']}; color: ${T['--foreground']}; font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 1120px; margin: 0 auto; padding: 32px 28px 64px; }
h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.01em; }
h2 { font-size: 19px; margin: 0 0 4px; padding-top: 8px; }
h3 { font-size: 15px; margin: 22px 0 6px; }
p { margin: 4px 0; }
.muted { color: ${T['--muted-foreground']}; }
.small { font-size: 12px; }
header { border-bottom: 1px solid ${T['--border']}; padding-bottom: 16px; margin-bottom: 20px; }
nav ol { columns: 2; margin: 8px 0 0; padding-left: 20px; }
nav a, a { color: inherit; }
section { margin-top: 36px; }
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin: 12px 0; }
.stat { border: 1px solid ${T['--border']}; border-radius: 10px; padding: 10px 12px; }
.stat b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
.stat span { font-size: 12px; color: ${T['--muted-foreground']}; }
.graph { border: 1px solid ${T['--border']}; border-radius: 10px; overflow: auto; margin-top: 10px; }
.graph svg { display: block; max-width: 100%; height: auto; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12.5px; }
thead { display: table-header-group; }
th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid ${T['--border']}; vertical-align: top; }
th { font-weight: 600; background: #fafafa; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr, .keep { break-inside: avoid; }
code { font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
code.loc { white-space: nowrap; }
.badge { display: inline-block; border-radius: 6px; padding: 0 6px; font-size: 11.5px; font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
.sev-error { color: #fff; background: ${T['--destructive']}; }
.sev-warning { color: #3d2a00; background: #f6c343; }
.sev-info { color: ${T['--foreground']}; border-color: ${T['--border']}; }
.bar { display: flex; height: 16px; border-radius: 5px; overflow: hidden; gap: 2px; margin: 6px 0 4px; }
.bar span { display: block; height: 100%; }
.dist { display: grid; grid-template-columns: 150px 1fr; gap: 6px 14px; align-items: center; margin-top: 10px; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; margin-top: 8px; }
.legend i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: 5px; vertical-align: -2px; }
.more { font-size: 12px; color: ${T['--muted-foreground']}; margin-top: 6px; }
footer { margin-top: 48px; border-top: 1px solid ${T['--border']}; padding-top: 12px; font-size: 12px; color: ${T['--muted-foreground']}; }
@page { margin: 14mm; }
@media print {
  main { max-width: none; padding: 0; }
  section { break-before: page; margin-top: 0; }
  nav { display: none; }
  .graph { overflow: visible; }
  a { text-decoration: none; }
}
`;

interface Col<R> {
  label: string;
  num?: boolean;
  cell: (r: R) => string;
}

/** A table of at most REPORT_ROW_CAP rows, with a note when rows were left out. */
function table<R>(rows: R[], cols: Col<R>[], csvName: string, empty = 'None.'): string {
  if (!rows.length) return `<p class="muted">${xml(empty)}</p>`;
  const shown = rows.slice(0, REPORT_ROW_CAP);
  const head = `<thead><tr>${cols.map((c) => `<th${c.num ? ' class="num"' : ''}>${xml(c.label)}</th>`).join('')}</tr></thead>`;
  const body = shown.map((r) => `<tr>${cols.map((c) => `<td${c.num ? ' class="num"' : ''}>${c.cell(r)}</td>`).join('')}</tr>`).join('\n');
  const more = rows.length > shown.length ? `<p class="more">${n(rows.length - shown.length)} more in the CSV export (${xml(csvName)}).</p>` : '';
  return `<table>${head}<tbody>${body}</tbody></table>${more}`;
}

const sev = (s: Severity) => `<span class="badge sev-${s}">${SEVERITY_LABEL[s]}</span>`;
const levelBadge = (l: Level | undefined) =>
  l === undefined ? '<span class="muted">–</span>' : `<span class="badge" style="background:${levelColor(l, 'light')};color:${levelInk(l, 'light')}">${LEVEL_LABEL[l]}</span>`;

function stat(value: string, label: string): string {
  return `<div class="stat"><b>${value}</b><span>${xml(label)}</span></div>`;
}

function location(d: Diagnostic): string {
  if (!d.evidence) return '';
  // The file name only (the full path is in the tooltip and the CSV), as the app shows evidence.
  const name = d.evidence.file.slice(d.evidence.file.lastIndexOf('/') + 1);
  return `<code class="loc" title="${xml(d.evidence.file)}">${xml(name)}:${d.evidence.line}</code>`;
}

/** The static HTML report: no scripts, no outside requests, light theme, prints with a page per section. */
export function buildReport(d: ReportData): string {
  const { model, insights, quality, levels, problems } = d;
  const logic = buildLogicIds(model);
  const modules = model.modules.filter((m) => !logic.has(m.id) && m.kind !== 'root');
  const files = model.code?.files ?? [];
  const hidden = d.filter.showBuildLogic ? new Set<string>() : logic;
  const shownFiles = files.filter((f) => fileVisible(f, d.filter, d.choices, hidden));
  const loc = shownFiles.reduce((a, f) => a + f.loc, 0);
  const classCount = model.code ? visibleClasses(model, d.filter).size : 0;
  const usage = libraryUsage(model);
  const libRows = model.libraries
    .map((l) => {
      const edges = (usage.get(l.id) ?? []).filter((e) => !hidden.has(e.from) && edgeVisible(e, d.filter, d.choices));
      return { lib: l, users: new Set(edges.map((e) => e.from)).size, configs: [...new Set(edges.map((e) => e.config.base))].sort() };
    })
    .filter((r) => r.users > 0)
    .sort((a, b) => Number(b.lib.versions.length > 1) - Number(a.lib.versions.length > 1) || b.users - a.users || a.lib.id.localeCompare(b.lib.id));
  const bySeverity = (s: Severity) => problems.filter((p) => p.severity === s).length;
  const sortedProblems = [...problems].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const sections: { id: string; title: string; html: string }[] = [];

  // Overview
  sections.push({
    id: 'overview',
    title: 'Overview',
    html: `<div class="stats">
${stat(n(modules.length), 'Gradle modules')}
${stat(n(shownFiles.length), 'Java and Kotlin files')}
${stat(n(loc), 'Lines of code')}
${stat(n(classCount), 'Classes')}
${stat(n(libRows.length), 'Libraries used')}
${stat(n(bySeverity('error')), 'Errors')}
${stat(n(bySeverity('warning')), 'Warnings')}
${stat(n(bySeverity('info')), 'Notes')}
</div>
${model.di?.frameworks.length ? `<p>Dependency injection: ${model.di.frameworks.map((f) => (f === 'dagger' ? 'Dagger / Hilt' : 'Koin')).join(', ')}.</p>` : ''}
<div class="keep">
<h3>Module graph</h3>
<p class="muted small">Every module under the current filter, coloured by module kind, grouped by folder. Arrows point from a module to what it depends on.</p>
${d.moduleGraphSvg ? `<div class="graph">${d.moduleGraphSvg.replace(/^<\?xml[^>]*>\s*/, '')}</div>` : '<p class="muted">No modules to draw with the current filter.</p>'}
</div>`,
  });

  // Problems
  const catRows = CATEGORY_ORDER.map((c) => {
    const ps = problems.filter((p) => problemCategory(p) === c);
    return { c, error: ps.filter((p) => p.severity === 'error').length, warning: ps.filter((p) => p.severity === 'warning').length, info: ps.filter((p) => p.severity === 'info').length };
  }).filter((r) => r.error + r.warning + r.info > 0);
  sections.push({
    id: 'problems',
    title: 'Problems',
    html: `${table(catRows, [
      { label: 'Category', cell: (r) => xml(CATEGORY_LABEL[r.c]) },
      { label: 'Errors', num: true, cell: (r) => n(r.error) },
      { label: 'Warnings', num: true, cell: (r) => n(r.warning) },
      { label: 'Notes', num: true, cell: (r) => n(r.info) },
    ], 'problems.csv', 'No problems found.')}
<h3>All problems</h3>
<p class="muted small">Errors first, then warnings, then notes.</p>
${table(sortedProblems, [
      { label: 'Severity', cell: (p) => sev(p.severity) },
      { label: 'Category', cell: (p) => xml(CATEGORY_LABEL[problemCategory(p)]) },
      { label: 'Problem', cell: (p) => xml(p.message) },
      { label: 'Modules', cell: (p) => xml((p.modules ?? []).map(d.modulePath).join(', ')) },
      { label: 'Where', cell: location },
    ], 'problems.csv', 'No problems found.')}`,
  });

  // Cycles
  const cycleTable = (list: Cycle[]) =>
    table(list, [
      { label: 'Members', num: true, cell: (c) => n(c.nodes.length) },
      { label: 'Example loop', cell: (c) => `<code>${xml(c.example.map((id) => cycleNodeLabel(model, c, id)).join(' → '))}</code>` },
      { label: 'Cheapest link to break', cell: (c) => (c.weakest[0] ? `<code>${xml(`${cycleNodeLabel(model, c, c.weakest[0].from)} → ${cycleNodeLabel(model, c, c.weakest[0].to)}`)}</code> <span class="muted">(${n(c.weakest[0].count)})</span>` : '') },
    ], 'cycles.csv', 'No cycles.');
  const cy = insights.cycles;
  sections.push({
    id: 'cycles',
    title: 'Cycles',
    html: `<p class="muted small">Worked out from production code, as in the Insights tab. Largest first.</p>
<div class="stats">${stat(n(cy.modules.length), 'Module cycles')}${stat(n(cy.packages.length), 'Package cycles')}${stat(n(cy.classes.length), 'Class cycles')}</div>
<h3>Module cycles</h3>${cycleTable([...cy.modules].sort((a, b) => b.nodes.length - a.nodes.length))}
<h3>Package cycles</h3>${cycleTable([...cy.packages].sort((a, b) => b.nodes.length - a.nodes.length))}
<h3>Class cycles</h3>${cycleTable([...cy.classes].sort((a, b) => b.nodes.length - a.nodes.length))}`,
  });

  // Metrics
  const mm = [...insights.metrics.modules].sort((a, b) => b.dependents - a.dependents || b.fanIn - a.fanIn);
  const pm = [...insights.metrics.packages].sort((a, b) => b.fanIn - a.fanIn || b.fanOut - a.fanOut);
  sections.push({
    id: 'metrics',
    title: 'Metrics',
    html: `<p class="muted small">Production code, as in the Insights tab. Longest dependency chain: ${insights.metrics.longestChain.length ? `<code>${xml(insights.metrics.longestChain.map(d.modulePath).join(' → '))}</code>` : '–'}.</p>
<h3>Modules</h3>
<p class="muted small">Sorted by how many modules a change can affect.</p>
${table(mm, [
      { label: 'Module', cell: (m) => `<code>${xml(d.modulePath(m.id))}</code>` },
      { label: 'Fan-in', num: true, cell: (m) => n(m.fanIn) },
      { label: 'Fan-out', num: true, cell: (m) => n(m.fanOut) },
      { label: 'Instability', num: true, cell: (m) => f2(m.instability) },
      { label: 'Depth', num: true, cell: (m) => n(m.depth) },
      { label: 'Affects', num: true, cell: (m) => n(m.dependents) },
      { label: 'Libraries', num: true, cell: (m) => n(m.libraries) },
      { label: 'Files', num: true, cell: (m) => n(m.files) },
      { label: 'Lines', num: true, cell: (m) => n(m.lines) },
      { label: 'Classes', num: true, cell: (m) => n(m.classes) },
    ], 'module-metrics.csv', 'No modules.')}
<h3>Packages</h3>
<p class="muted small">Sorted by fan-in (most used first).</p>
${table(pm, [
      { label: 'Package', cell: (p) => `<code>${xml(p.package || '(default package)')}</code>` },
      { label: 'Module', cell: (p) => `<code>${xml(d.modulePath(p.module))}</code>` },
      { label: 'Fan-in', num: true, cell: (p) => n(p.fanIn) },
      { label: 'Fan-out', num: true, cell: (p) => n(p.fanOut) },
      { label: 'Instability', num: true, cell: (p) => f2(p.instability) },
      { label: 'Classes', num: true, cell: (p) => n(p.classes) },
      { label: 'Lines', num: true, cell: (p) => n(p.lines) },
    ], 'package-metrics.csv', 'No packages.')}`,
  });

  // Quality
  const own = new Map<number, number>();
  for (const r of quality.rows) own.set(r.unit, r.u.loc);
  for (const r of quality.rows) if (r.u.parent >= 0 && own.has(r.u.parent)) own.set(r.u.parent, Math.max(0, own.get(r.u.parent)! - r.u.loc));
  const dist = (a: Attribute) => {
    const lines = [0, 0, 0, 0, 0];
    const classes = [0, 0, 0, 0, 0];
    for (const r of quality.rows) {
      const l = levels.get(r.unit)?.attr[a];
      if (l === undefined) continue;
      lines[l] = lines[l]! + (own.get(r.unit) ?? 0);
      classes[l] = classes[l]! + 1;
    }
    const total = lines.reduce((x, y) => x + y, 0);
    const bar = total
      ? `<div class="bar" role="img" aria-label="${xml(LEVELS.map((l) => `${LEVEL_LABEL[l]} ${Math.round((lines[l]! / total) * 100)}%`).join(', '))}">${LEVELS.filter((l) => lines[l]! > 0)
          .map((l) => `<span style="width:${((lines[l]! / total) * 100).toFixed(2)}%;background:${levelColor(l, 'light')}" title="${LEVEL_LABEL[l]}: ${n(lines[l])} lines, ${n(classes[l])} classes"></span>`)
          .join('')}</div>`
      : '<p class="muted small">No value.</p>';
    const counts = LEVELS.map((l) => `${LEVEL_LABEL[l]} ${total ? Math.round((lines[l]! / total) * 100) : 0}% (${n(classes[l])})`).join(' · ');
    return `<div><b>${xml(ATTRIBUTE_LABEL[a])}</b></div><div>${bar}<div class="small muted">${counts}</div></div>`;
  };
  const problematic = quality.rows
    .filter((r) => levels.get(r.unit)?.problematic)
    .sort((a, b) => Number(levels.get(b.unit)!.highly) - Number(levels.get(a.unit)!.highly) || (levels.get(b.unit)!.overall ?? 0) - (levels.get(a.unit)!.overall ?? 0) || b.u.loc - a.u.loc);
  const highly = quality.rows.filter((r) => levels.get(r.unit)?.highly).length;
  sections.push({
    id: 'quality',
    title: 'Class quality',
    html: quality.rows.length
      ? `<p class="muted small">${d.editedThresholds ? 'Levels use edited thresholds (saved in the analysis JSON).' : 'Levels use the default thresholds.'} RFC is approximate (no type resolution).</p>
<div class="stats">${stat(n(quality.rows.length), 'Classes measured')}${stat(n(problematic.length), 'Problematic (high in coupling, complexity or lack of cohesion)')}${stat(n(highly), 'Highly problematic (high in all three)')}</div>
<h3>Share of lines of code in each level</h3>
<div class="legend">${LEVELS.map((l) => `<span><i style="background:${levelColor(l, 'light')}"></i>${LEVEL_LABEL[l]}</span>`).join('')}</div>
<div class="dist">${ATTRIBUTE_ORDER.map(dist).join('\n')}</div>
<h3>Problematic classes</h3>
<p class="muted small">Highly problematic first, then by overall level and size.</p>
${table(problematic, [
          { label: 'Class', cell: (r) => `<code>${xml(r.u.name)}</code>` },
          { label: 'Module', cell: (r) => `<code>${xml(d.modulePath(r.cls.module))}</code>` },
          { label: 'Overall', cell: (r) => levelBadge(levels.get(r.unit)?.overall) },
          { label: 'Coupling', cell: (r) => levelBadge(levels.get(r.unit)?.attr.coupling) },
          { label: 'Complexity', cell: (r) => levelBadge(levels.get(r.unit)?.attr.complexity) },
          { label: 'Lack of cohesion', cell: (r) => levelBadge(levels.get(r.unit)?.attr.cohesion) },
          { label: 'LOC', num: true, cell: (r) => n(r.u.loc) },
          { label: 'WMC', num: true, cell: (r) => n(r.m.wmc) },
          { label: 'CBO', num: true, cell: (r) => n(r.m.cbo) },
          { label: 'LCOM4', num: true, cell: (r) => n(r.m.lcom4) },
        ], 'classes.csv', 'No problematic classes.')}`
      : '<p class="muted">No class metrics in this analysis. Re-analyse the folder to get them.</p>',
  });

  // Libraries
  sections.push({
    id: 'libraries',
    title: 'Libraries',
    html: `<p class="muted small">Version conflicts first, then by how many modules use each.</p>
${table(libRows, [
      { label: 'Library', cell: (r) => `<code>${xml(r.lib.id)}</code>` },
      { label: 'Versions', cell: (r) => (r.lib.versions.length > 1 ? `<span class="badge sev-warning">${r.lib.versions.length} versions</span> ` : '') + xml(r.lib.versions.join(', ')) },
      { label: 'Modules', num: true, cell: (r) => n(r.users) },
      { label: 'Configurations', cell: (r) => xml(r.configs.join(', ')) },
    ], 'libraries.csv', 'No libraries.')}`,
  });

  // DI
  const di = model.di;
  if (di) {
    const vis = diVisibility(model, d.filter);
    const bindings = di.bindings.filter((_, i) => vis.bindings.has(i));
    const containers = di.containers.filter((c) => vis.containers.has(c.id));
    const perContainer = new Map<string, number>();
    for (const b of bindings) if (b.container) perContainer.set(b.container, (perContainer.get(b.container) ?? 0) + 1);
    const unresolved = bindings.reduce((a, b) => a + b.needs.filter((x) => !x.targets.length && !x.builtin).length, 0);
    const diProblems = sortedProblems.filter((p) => problemCategory(p) === 'di');
    sections.push({
      id: 'di',
      title: 'Dependency injection',
      html: `<div class="stats">${stat(n(containers.length), 'Containers')}${stat(n(bindings.filter((b) => b.role === 'provider').length), 'Providers')}${stat(n(bindings.filter((b) => b.role === 'consumer').length), 'Injection sites')}${stat(n(unresolved), 'Needs with no provider')}</div>
<h3>Containers</h3>
${table(
  [...containers].sort((a, b) => (perContainer.get(b.id) ?? 0) - (perContainer.get(a.id) ?? 0)),
  [
    { label: 'Container', cell: (c) => `<code>${xml(c.name)}</code>` },
    { label: 'Kind', cell: (c) => xml(CONTAINER_LABEL[c.kind]) },
    { label: 'Framework', cell: (c) => (c.framework === 'dagger' ? 'Dagger / Hilt' : 'Koin') },
    { label: 'Module', cell: (c) => (c.module ? `<code>${xml(d.modulePath(c.module))}</code>` : '') },
    { label: 'Bindings', num: true, cell: (c) => n(perContainer.get(c.id) ?? 0) },
  ],
  'di-bindings.csv',
  'No containers.',
)}
<h3>Health findings</h3>
${table(diProblems, [
  { label: 'Severity', cell: (p) => sev(p.severity) },
  { label: 'Finding', cell: (p) => xml(p.message) },
  { label: 'Where', cell: location },
], 'problems.csv', 'No findings.')}`,
    });
  }

  const nav = `<nav><b class="small">Contents</b><ol class="small">${sections.map((s) => `<li><a href="#${s.id}">${xml(s.title)}</a></li>`).join('')}</ol></nav>`;
  const when = d.exportedAt.toISOString().slice(0, 16).replace('T', ' ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="CodeBuddy ${xml(d.appVersion)}">
<title>${xml(model.name)} · CodeBuddy report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<h1>${xml(model.name)}</h1>
<p class="muted">CodeBuddy report · exported ${xml(when)} UTC · CodeBuddy ${xml(d.appVersion)}</p>
<p class="small">Filter: ${xml(d.filterText)}</p>
${nav}
</header>
${sections.map((s, i) => `<section id="${s.id}"${i === 0 ? ' style="break-before:auto"' : ''}>\n<h2>${xml(s.title)}</h2>\n${s.html}\n</section>`).join('\n')}
<footer>Made with CodeBuddy, which analyses Android projects in the browser. Nothing in this report was uploaded anywhere.</footer>
</main>
</body>
</html>
`;
}
