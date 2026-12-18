import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

async function openExport(page: Page) {
  await page.getByTestId('project-actions').click();
  await page.getByTestId('open-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
}

/** Clicks Download and saves the file; returns its name, path and bytes. */
async function download(page: Page, testInfo: { outputPath: (n: string) => string }, button = 'export-download') {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(button).click()]);
  const path = testInfo.outputPath(d.suggestedFilename());
  await d.saveAs(path);
  await expect(page.getByTestId('export-status')).toHaveAttribute('data-kind', 'done');
  return { name: d.suggestedFilename(), path, bytes: readFileSync(path) };
}

/** Checks an SVG document parses in the browser and has the given title. */
async function expectSvg(page: Page, svg: string, title: string) {
  const r = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, 'image/svg+xml');
    return { error: doc.getElementsByTagName('parsererror').length > 0, title: doc.querySelector('title')?.textContent ?? '', root: doc.documentElement.nodeName, bg: doc.querySelector('rect')?.getAttribute('fill') };
  }, svg);
  expect(r.error).toBe(false);
  expect(r.root).toBe('svg');
  expect(r.title).toBe(title);
  // Exports are always light.
  expect(r.bg).toBe('#ffffff');
}

const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

test('Export: graphs as SVG, PNG, Mermaid and DOT; Quality map', async ({ page, browserName, context }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('quality'));
  // Dark theme: exports still come out light.
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();

  await openExport(page);
  await expect(page.getByTestId('export-item-modules')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('export-counts')).toContainText('nodes');
  await shot(page, `export-dialog-${browserName}`);

  const svg = await download(page, testInfo);
  expect(svg.name).toBe('quality-modules.svg');
  const svgText = svg.bytes.toString('utf8');
  await expectSvg(page, svgText, 'quality · Module graph');
  expect(svgText).toContain(':core');
  expect(svgText).toContain('Module kind');

  // PNG at 2× is twice the SVG's size.
  await page.getByTestId('format-png').click();
  await expect(page.getByTestId('scale-2')).toHaveAttribute('data-state', 'on');
  const png = await download(page, testInfo);
  expect(png.name).toBe('quality-modules.png');
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
  const w = Number(svgText.match(/<svg[^>]*\swidth="(\d+)"/)![1]);
  const h = Number(svgText.match(/<svg[^>]*\sheight="(\d+)"/)![1]);
  expect(pngSize(png.bytes)).toEqual({ w: w * 2, h: h * 2 });

  await page.getByTestId('format-mermaid').click();
  const mmd = await download(page, testInfo);
  expect(mmd.name).toBe('quality-modules.mmd');
  expect(mmd.bytes.toString()).toMatch(/^%% quality · Module graph\n[\s\S]*flowchart TD/);
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId('export-copy').click();
    await expect(page.getByTestId('export-status')).toContainText('Copied Mermaid text');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(mmd.bytes.toString());
  } else {
    await expect(page.getByTestId('export-copy')).toBeEnabled();
  }

  await page.getByTestId('format-dot').click();
  const dot = await download(page, testInfo);
  expect(dot.name).toBe('quality-modules.dot');
  expect(dot.bytes.toString()).toContain('digraph "quality · Module graph" {');

  // Code graph at its current level (packages).
  await page.getByTestId('export-item-code').click();
  await page.getByTestId('format-svg').click();
  const code = await download(page, testInfo);
  expect(code.name).toBe('quality-code-packages.svg');
  await expectSvg(page, code.bytes.toString('utf8'), 'quality · Code graph');

  // Quality map: treemap by default, PNG at 1×.
  await page.getByTestId('export-item-map').click();
  const map = await download(page, testInfo);
  expect(map.name).toBe('quality-quality-treemap.svg');
  await expectSvg(page, map.bytes.toString('utf8'), 'quality · Quality map · Treemap');
  expect(map.bytes.toString()).toContain('Very high');
  await page.getByTestId('format-png').click();
  await page.getByTestId('scale-1').click();
  const mapPng = await download(page, testInfo);
  expect(pngSize(mapPng.bytes).w).toBeGreaterThanOrEqual(1600);

  expect(errors).toEqual([]);
});

test('Export: CSV tables (one CSV or a ZIP) follow the filter; JSON', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('quality'));
  await openExport(page);
  await page.getByTestId('export-item-tables').click();
  await expect(page.getByTestId('export-tables')).toContainText('rows');

  const zip = await download(page, testInfo);
  expect(zip.name).toBe('quality-tables.zip');
  expect(zip.bytes.subarray(0, 2).toString()).toBe('PK');
  for (const name of ['module-metrics.csv', 'package-metrics.csv', 'classes.csv', 'problems.csv', 'cycles.csv', 'libraries.csv', 'di-bindings.csv']) expect(zip.bytes.includes(Buffer.from(name))).toBe(true);

  // Just one table: a plain CSV with a BOM.
  await page.getByRole('button', { name: 'Select none' }).click();
  await page.getByTestId('table-classes').click();
  const csv = await download(page, testInfo);
  expect(csv.name).toBe('quality-classes.csv');
  const text = csv.bytes.toString('utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('God');
  const prodRows = text.trim().split('\r\n').length;

  // Adding unit tests to the filter adds their classes.
  await page.keyboard.press('Escape');
  await page.getByTestId('filters').click();
  await page.getByLabel('Unit tests').click();
  await page.keyboard.press('Escape');
  await openExport(page);
  await page.getByTestId('export-item-tables').click();
  // The dialog remembers the picked tables.
  await expect(page.getByTestId('table-classes')).toHaveAttribute('data-state', 'checked');
  await expect(page.getByTestId('table-problems')).toHaveAttribute('data-state', 'unchecked');
  const withTests = await download(page, testInfo);
  expect(withTests.bytes.toString('utf8').trim().split('\r\n').length).toBeGreaterThan(prodRows);

  await page.getByTestId('export-item-json').click();
  const json = await download(page, testInfo);
  expect(json.name).toMatch(/^quality-codebuddy-\d{4}-\d{2}-\d{2}\.json$/);
  expect(errors).toEqual([]);
});

test('Export: HTML report opens offline with every section', async ({ page, browser, browserName }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('quality'));
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('palette-export').click();
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await page.getByTestId('export-item-report').click();
  const report = await download(page, testInfo);
  expect(report.name).toBe('quality-report.html');
  const html = report.bytes.toString('utf8');
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/(src|href)="https?:/i);
  expect(html).toContain('Production code');

  const tab = await browser.newPage();
  const requests: string[] = [];
  const tabErrors: string[] = [];
  tab.on('request', (r) => requests.push(r.url()));
  tab.on('console', (m) => m.type() === 'error' && tabErrors.push(m.text()));
  await tab.goto(pathToFileURL(report.path).href);
  for (const h of ['Overview', 'Problems', 'Cycles', 'Metrics', 'Class quality', 'Libraries']) await expect(tab.getByRole('heading', { name: h, exact: true })).toBeVisible();
  await expect(tab.locator('#overview svg')).toBeVisible();
  await expect(tab.locator('#quality')).toContainText('God');
  await tab.screenshot({ path: testInfo.outputPath(`report-${browserName}.png`), fullPage: true });
  if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/report-${browserName}.png`, fullPage: true });
  expect(requests.filter((u) => !u.startsWith('file:') && !u.startsWith('data:'))).toEqual([]);
  expect(tabErrors).toEqual([]);
  await tab.close();
  expect(errors).toEqual([]);
});

test('Export: DI graph and the empty state', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('di-graph'));
  await openExport(page);
  await page.getByTestId('export-item-di').click();
  await expect(page.getByTestId('export-counts')).toContainText('nodes');
  const di = await download(page, testInfo);
  expect(di.name).toBe('di-graph-di-containers.svg');
  await expectSvg(page, di.bytes.toString('utf8'), 'di-graph · DI graph');
  await page.getByTestId('format-dot').click();
  const dot = await download(page, testInfo);
  expect(dot.bytes.toString()).toContain('subgraph cluster_');

  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('Export: says why there is nothing to export', async ({ page }) => {
  const errors = await openApp(page);
  // Only build logic has Kotlin here, and build logic is hidden by default.
  await openFolder(page, fixture('legacy-groovy'));
  await openExport(page);
  await page.getByTestId('export-item-code').click();
  await expect(page.getByTestId('export-empty')).toContainText('Nothing to show');
  await expect(page.getByTestId('export-download')).toHaveCount(0);
  await page.getByTestId('export-item-map').click();
  await expect(page.getByTestId('export-empty')).toContainText('No class metrics');
  expect(errors).toEqual([]);
});
