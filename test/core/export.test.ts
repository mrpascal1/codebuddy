import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { allProblems, insightsOf } from '@/core/analysis/insights';
import { BOM, csvField, toCsv } from '@/core/export/csv';
import { mermaidText, toDot, toMermaid, type TextGraph } from '@/core/export/graphText';
import { hexColor, type Scene } from '@/core/export/scene';
import { sceneToSvg, xml } from '@/core/export/svg';
import { crc32, zip } from '@/core/export/zip';
import { DEFAULT_FILTER, variantChoices, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { DEFAULT_THRESHOLDS } from '@/core/quality/levels';
import { classQuality, qualityProblems, rowLevels } from '@/core/quality/metrics';
import { LIGHT_TOKENS } from '@/app/graph/palette';
import { REPORT_ROW_CAP, buildReport } from '@/app/export/report';
import { TABLE_ORDER, buildTable, type TableData } from '@/app/export/tables';
import { exportName, fitScale, CANVAS_MAX_AREA, CANVAS_MAX_SIDE } from '@/app/export/files';
import { analyzeFolderWithCode, fixturePath } from '../helpers/analyze';

/** Minimal XML well-formedness: every tag closed in order, attributes quoted, no stray `<` or `&`. */
function wellFormed(doc: string): boolean {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g;
  let last = 0;
  for (let m = re.exec(doc); m; m = re.exec(doc)) {
    const between = doc.slice(last, m.index);
    if (/[<]/.test(between) || /&(?!(amp|lt|gt|quot|#39|#\d+);)/.test(between)) return false;
    last = re.lastIndex;
    if (!m[2]) continue;
    if (m[1]) {
      if (stack.pop() !== m[2]) return false;
    } else if (!m[4]) stack.push(m[2]);
  }
  return stack.length === 0 && !/[<]/.test(doc.slice(last));
}

const SAMPLE: TextGraph = {
  title: 'demo · Code graph',
  notes: ['Packages', 'Filter: Production code'],
  direction: 'DOWN',
  groups: [
    { id: 'm:app', label: ':app', stroke: '#257de0' },
    { id: 'p:app|ui', label: 'com.ex "ui" <main>', parent: 'm:app' },
    { id: 'm:empty', label: 'nothing inside' },
  ],
  nodes: [
    { id: 'a', label: 'Map<String, List<Foo>>', parent: 'p:app|ui', stroke: '#257de0', fill: 'rgb(230, 240, 252)' },
    { id: 'b', label: 'end', parent: 'm:app', stroke: '#257de0', fill: '#eef', italic: true, dashed: true },
    { id: 'c', label: 'C# & "quotes" \\ back', stroke: '#8a8a8a', fill: '#ffffff', dashed: true },
  ],
  edges: [
    { id: 'e1', source: 'a', target: 'b', style: 'solid' },
    { id: 'e2', source: 'b', target: 'c', style: 'dashed', hollow: true, label: 'inherits' },
    { id: 'e3', source: 'c', target: 'a', style: 'dotted', label: 'cycle', color: '#e7000b', width: 2 },
  ],
};

describe('text formats', () => {
  it('writes Mermaid with nested subgraphs, safe ids and escaped labels', () => {
    const m = toMermaid(SAMPLE);
    expect(m.split('\n').slice(0, 4)).toEqual(['%% demo · Code graph', '%% Packages', '%% Filter: Production code', 'flowchart TD']);
    expect(m).toContain('  subgraph g1[":app"]\n    subgraph g2["com.ex #quot;ui#quot; #lt;main#gt;"]\n      n1["Map#lt;String, List#lt;Foo#gt;#gt;"]\n    end\n    n2["end"]\n  end');
    // Empty groups are left out, like on the canvas.
    expect(m).not.toContain('nothing inside');
    expect(m).toContain('  n3["C#35; #amp; #quot;quotes#quot; \\ back"]');
    expect(m).toContain('  n1 --> n2\n  n2 -.->|"inherits"| n3\n  n3 -.->|"cycle"| n1');
    expect(m).toContain('  linkStyle 2 stroke:#e7000b,stroke-width:2px');
    expect(m).toMatch(/classDef k\d fill:#e6f0fc,stroke:#257de0,stroke-width:1.5px\n {2}class n1 k\d/);
    expect(m).toMatch(/stroke-dasharray:5 3,font-style:italic\n {2}class n2 /);
    expect(mermaidText('a\nb')).toBe('a b');
    expect(toMermaid({ ...SAMPLE, direction: 'RIGHT' })).toContain('flowchart LR');
  });

  it('writes DOT with clusters, quoted ids and edge styles', () => {
    const d = toDot(SAMPLE);
    expect(d).toContain('digraph "demo · Code graph" {');
    expect(d).toContain('rankdir=TB');
    expect(d).toMatch(/subgraph cluster_1 \{\n {4}label=":app";[^\n]*\n {4}subgraph cluster_2 \{\n {6}label="com.ex \\"ui\\" <main>";/);
    expect(d).toContain('n3 [label="C# & \\"quotes\\" \\\\ back", fillcolor="#ffffff", color="#8a8a8a", style="rounded,filled,dashed"];');
    expect(d).toContain('n2 -> n3 [style=dashed, arrowhead=empty, tooltip="inherits"];');
    expect(d).toContain('n3 -> n1 [style=dotted, color="#e7000b", penwidth=2, tooltip="cycle"];');
    expect(d).not.toContain('nothing inside');
    // Braces balance.
    expect(d.split('{').length).toBe(d.split('}').length);
    expect(toDot({ ...SAMPLE, direction: 'RIGHT' })).toContain('rankdir=LR');
  });

  it('turns any colour into hex', () => {
    expect(hexColor('rgb(230, 240, 252)')).toBe('#e6f0fc');
    expect(hexColor('#ABC')).toBe('#aabbcc');
    expect(hexColor('#257DE0')).toBe('#257de0');
    expect(hexColor('oklch(1 0 0)')).toBe('#888888');
  });
});

describe('SVG', () => {
  const scene: Scene = {
    width: 400,
    height: 200,
    background: '#ffffff',
    ink: '#0a0a0a',
    mutedInk: '#737373',
    title: 'demo · Module graph <all>',
    subtitle: 'All modules · Production code',
    groups: [{ id: 'g', label: ':core & co', x: 0, y: 0, w: 300, h: 120, stroke: '#ccc', fill: '#fafafa', ink: '#737373' }],
    nodes: [
      { id: 'a', label: ':app', x: 10, y: 20, w: 80, h: 30, stroke: '#257de0', fill: '#eef', ink: '#000' },
      { id: 'b', label: 'Map<K, V>', x: 200, y: 140, w: 90, h: 30, stroke: '#f47230', fill: '#fee', ink: '#000', dashed: true, italic: true },
    ],
    edges: [
      { id: 'ab', source: 'a', target: 'b', color: '#999', width: 1.25 },
      { id: 'ba', source: 'b', target: 'a', color: '#e7000b', width: 2, hollow: true, dash: [6, 4], opacity: 0.55 },
      { id: 'missing', source: 'a', target: 'zz', color: '#999', width: 1 },
    ],
    legend: [
      { type: 'heading', label: 'Module kind' },
      { type: 'swatch', label: 'Android app', stroke: '#257de0', fill: '#eef' },
      { type: 'line', label: 'api', color: '#999', width: 2 },
      { type: 'ramp', label: 'Colour: fan-in', low: '0', high: '9', colors: ['#111', '#222', '#333'] },
    ],
  };

  it('is a well-formed standalone document with title, legend and escaped text', () => {
    const svg = sceneToSvg(scene);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(wellFormed(svg)).toBe(true);
    expect(svg).toContain('<title>demo · Module graph &lt;all&gt;</title>');
    expect(svg).toContain('>Map&lt;K, V&gt;</text>');
    expect(svg).toContain('>:core &amp; co</text>');
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('opacity="0.55"');
    expect(svg).toContain('fill="none" stroke="#e7000b"'); // hollow arrowhead
    // Two links each way between the same pair: both drawn, the link to a missing node is not.
    expect(svg.match(/<polygon/g)).toHaveLength(2);
    for (const t of ['Module kind', 'Android app', 'api', 'Colour: fan-in: 0']) expect(svg).toContain(`>${t}</text>`);
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it('escapes all five XML characters', () => {
    expect(xml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('CSV and ZIP', () => {
  it('quotes, guards formulas and starts with a BOM', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField('+1')).toBe("'+1");
    expect(csvField('-x')).toBe("'-x");
    expect(csvField('@cmd')).toBe("'@cmd");
    expect(csvField(-1)).toBe('-1');
    expect(csvField(0.123456789)).toBe('0.123457');
    expect(csvField(undefined)).toBe('');
    expect(csvField(true)).toBe('yes');
    const doc = toCsv(['A', 'B'], [[1, 'x'], [undefined, 'y,z']]);
    expect(doc).toBe(`${BOM}A,B\r\n1,x\r\n,"y,z"\r\n`);
  });

  it('writes a valid stored ZIP', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const files = [
      { name: 'a.csv', data: new TextEncoder().encode('hello') },
      { name: 'ü.csv', data: new TextEncoder().encode('') },
    ];
    const z = zip(files, new Date(2026, 11, 18, 10, 30, 20));
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint16(6, true)).toBe(0x0800); // UTF-8 names
    expect(v.getUint32(14, true)).toBe(crc32(files[0]!.data));
    expect(new TextDecoder().decode(z.subarray(30, 35))).toBe('a.csv');
    expect(new TextDecoder().decode(z.subarray(35, 40))).toBe('hello');
    // End of central directory: 2 entries, central directory right after the local entries.
    const end = z.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cdOffset = v.getUint32(end + 16, true);
    expect(cdOffset).toBe(30 + 5 + 5 + 30 + new TextEncoder().encode('ü.csv').length);
    expect(v.getUint32(cdOffset, true)).toBe(0x02014b50);
    expect(v.getUint16(cdOffset + 14, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 18);
  });
});

describe('export helpers', () => {
  it('names files like the JSON save', () => {
    expect(exportName('nowinandroid', 'code-packages', 'svg')).toBe('nowinandroid-code-packages.svg');
    expect(exportName('My App!', 'report', 'html')).toBe('My-App-report.html');
    expect(exportName('***', 'tables', 'zip')).toBe('project-tables.zip');
  });

  it('keeps PNGs inside the browser canvas limits', () => {
    expect(fitScale(1000, 800, 2)).toBe(2);
    const s = fitScale(12_000, 3_000, 3);
    expect(12_000 * s).toBeLessThanOrEqual(CANVAS_MAX_SIDE);
    const big = fitScale(10_000, 10_000, 2);
    expect(10_000 * 10_000 * big * big).toBeLessThanOrEqual(CANVAS_MAX_AREA + 1);
  });

  it('light tokens match the light theme in styles.css', () => {
    const css = readFileSync(fileURLToPath(new URL('../../src/styles.css', import.meta.url)), 'utf8');
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    // oklch → sRGB (CSS Color 4).
    const toHex = (l: number, c: number, hDeg: number) => {
      const h = (hDeg * Math.PI) / 180;
      const a = c * Math.cos(h);
      const b = c * Math.sin(h);
      const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
      const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
      const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
      const lin = [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_, -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_];
      return lin.map((x) => {
        const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(0, x) ** (1 / 2.4) - 0.055;
        return Math.max(0, Math.min(255, Math.round(v * 255)));
      });
    };
    for (const [name, hex] of Object.entries(LIGHT_TOKENS)) {
      const m = root.match(new RegExp(`${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`));
      expect(m, name).toBeTruthy();
      const rgb = toHex(Number(m![1]), Number(m![2]), Number(m![3]));
      const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      rgb.forEach((v, i) => expect(Math.abs(v - want[i]!), `${name} channel ${i}`).toBeLessThanOrEqual(1));
    }
  });
});

describe('tables and report on the quality fixture', () => {
  let model: ProjectModel;
  const data = (filter: GraphFilter): TableData => {
    const quality = classQuality(model, filter);
    const levels = new Map(quality.rows.map((r) => [r.unit, rowLevels(r, DEFAULT_THRESHOLDS)]));
    const insights = insightsOf(model);
    return {
      model,
      insights,
      quality,
      levels,
      problems: allProblems(model, [], qualityProblems(model, DEFAULT_THRESHOLDS)),
      filter,
      choices: variantChoices(model),
      modulePath: (id) => model.modules.find((m) => m.id === id)?.path ?? id,
    };
  };

  beforeAll(async () => {
    const m = await analyzeFolderWithCode(fixturePath('synthetic/quality'));
    model = { ...m, stats: { files: {}, buildFilesRead: m.stats.buildFilesRead, ms: 0 } };
  }, 60_000);

  it('builds every table with one header per column', () => {
    const d = data(DEFAULT_FILTER);
    for (const k of TABLE_ORDER) {
      const t = buildTable(k, d);
      expect(t.name).toBe(`${k}.csv`);
      for (const r of t.rows) expect(r).toHaveLength(t.headers.length);
    }
    const classes = buildTable('classes', d);
    expect(classes.rows.length).toBe(d.quality.rows.length);
    const god = classes.rows.find((r) => r[0] === 'God')!;
    const col = (h: string) => god[classes.headers.indexOf(h)];
    expect(col('Highly problematic')).toBe(true);
    expect(col('Overall level')).toMatch(/High|Very high/);
    expect(col('RFC (approx.)')).toBeGreaterThan(0);
    // Nested classes name their outer class.
    const nested = classes.rows.find((r) => String(r[0]).includes('.'));
    if (nested) expect(nested[2]).toBe(String(nested[0]).split('.')[0]);
    const problems = buildTable('problems', d);
    expect(problems.rows.some((r) => r[2] === 'highly-problematic-class')).toBe(true);
    expect(buildTable('module-metrics', d).rows.map((r) => r[0])).toContain(':app');
  });

  it('follows the filter', () => {
    const prod = buildTable('classes', data(DEFAULT_FILTER)).rows.length;
    const withTests = buildTable('classes', data({ ...DEFAULT_FILTER, scopes: ['main', 'test'] })).rows.length;
    expect(withTests).toBeGreaterThan(prod);
  });

  it('writes a static report with every section', () => {
    const html = buildReport({ ...data(DEFAULT_FILTER), moduleGraphSvg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>g</title></svg>', filterText: 'Production code · all flavors', appVersion: '9.9.9', exportedAt: new Date('2026-12-18T10:00:00Z'), editedThresholds: false });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    for (const id of ['overview', 'problems', 'cycles', 'metrics', 'quality', 'libraries']) expect(html).toContain(`<section id="${id}"`);
    expect(html).toContain('Filter: Production code · all flavors');
    expect(html).toContain('CodeBuddy 9.9.9');
    expect(html).toContain('2026-12-18 10:00 UTC');
    expect(html).toContain('<title>g</title>');
    expect(html).toContain('>God</code>');
    expect(html).toContain('Levels use the default thresholds.');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//i);
    expect(wellFormed(html.replace(/<!DOCTYPE html>\n/, '').replace(/<meta[^>]*>/g, ''))).toBe(true);
  });

  it('caps long tables and says how many rows are in the CSV', () => {
    const d = data(DEFAULT_FILTER);
    const many = Array.from({ length: REPORT_ROW_CAP + 7 }, (_, i) => ({ ...d.problems[0]!, message: `p${i}` }));
    const html = buildReport({ ...d, problems: many, filterText: 'x', appVersion: '1', exportedAt: new Date(), editedThresholds: true });
    expect(html).toContain('7 more in the CSV export (problems.csv).');
    expect(html).toContain('>p499<');
    expect(html).not.toContain('>p500<');
    expect(html).toContain('Levels use edited thresholds');
  });
});
