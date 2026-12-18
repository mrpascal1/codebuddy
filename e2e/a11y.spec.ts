import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fixture, openApp, ossFixture } from './app';

/** Now in Android when its checkout is there (npm run fixtures), else a committed project with modules, code and DI. */
const PROJECT = existsSync(ossFixture('nowinandroid')) ? ossFixture('nowinandroid') : fixture('di-graph');

/**
 * axe-core over every screen, tab, sub-tab and dialog, in the light and the dark theme. Serious and critical findings
 * fail the test; moderate and minor ones are listed in the report (attachment "axe-findings") and the console.
 */
type Finding = { where: string; id: string; impact: string; help: string; targets: string[] };

for (const theme of ['light', 'dark'] as const) {
  test(`axe: no serious or critical findings (${theme})`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const findings: Finding[] = [];
    const scan = (where: string) => axeScan(page, `${theme} ${where}`, findings);

    await openApp(page);
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await scan('start screen');

    // Empty folder notice and the no-Gradle screen.
    const dir = testInfo.outputPath('loose');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'README.md'), '# x\n');
    await page.getByTestId('folder-input').setInputFiles(dir);
    await expect(page.getByTestId('empty-folder')).toBeVisible();
    await scan('empty folder notice');
    writeFileSync(join(dir, 'src', 'Main.java'), 'class Main {}\n');
    await page.getByTestId('folder-input').setInputFiles(dir);
    await expect(page.getByTestId('no-gradle')).toBeVisible();
    await scan('no Gradle screen');
    await page.getByRole('button', { name: 'Back' }).click();

    // The analyzing screen, if it is still up when the scan starts (it is short on small projects).
    await page.getByTestId('folder-input').setInputFiles(PROJECT);
    if (await page.getByTestId('analyzing').isVisible()) await scan('analyzing screen').catch(() => undefined);
    await expect(page.getByTestId('workspace')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('module-graph')).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });
    await scan('Modules tab');

    await page.getByRole('tree', { name: 'Module tree' }).getByRole('button', { name: 'app', exact: true }).first().click();
    await scan('Modules tab, module selected');

    await page.getByTestId('tab-code').click();
    await graphIdle(page, 'code-graph');
    await scan('Code tab');

    await page.getByTestId('tab-di').click();
    await graphIdle(page, 'di-graph');
    await scan('DI tab, containers');
    await page.getByRole('radio', { name: /^Bindings/ }).click();
    await graphIdle(page, 'di-graph');
    await scan('DI tab, bindings');

    await page.getByTestId('tab-libraries').click();
    await scan('Libraries tab');

    await page.getByTestId('tab-insights').click();
    await scan('Insights, cycles');
    await page.getByTestId('insights-metrics').click();
    await scan('Insights, metrics');
    await page.getByTestId('insights-rules').click();
    await scan('Insights, rules');

    await page.getByTestId('tab-quality').click();
    await expect(page.locator('[data-testid="quality-view"][data-loading="true"]')).toHaveCount(0, { timeout: 30_000 });
    await scan('Quality, overview');
    await page.getByTestId('quality-tab-map').click();
    for (const mode of ['treemap', 'sunburst', 'circles']) {
      await page.getByTestId(`quality-map-${mode}`).click();
      await scan(`Quality, map (${mode})`);
    }
    await page.getByTestId('quality-tab-classes').click();
    await scan('Quality, classes');

    await page.getByTestId('tab-problems').click();
    await scan('Problems tab');

    await page.getByTestId('tab-modules').click();
    await page.getByTestId('filters').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan('Filters');
    await closeDialog(page);

    await page.getByTestId('project-actions').click();
    await page.getByTestId('open-export').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan('Export dialog');
    await closeDialog(page);

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan('Command palette');
    await closeDialog(page);

    await page.getByTestId('about-open').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await scan('About dialog');
    await closeDialog(page);

    await page.getByRole('button', { name: 'System check' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    // Scanned once the checks are done: while they run, "Run again" is disabled (and faded on purpose).
    await expect(page.getByRole('button', { name: 'Run again' })).toBeEnabled({ timeout: 60_000 });
    await scan('System check dialog');
    await closeDialog(page);

    report(findings, testInfo);
    const blocking = findings.filter((f) => f.impact === 'serious' || f.impact === 'critical');
    expect(blocking, blocking.map(line).join('\n')).toEqual([]);
  });
}

async function closeDialog(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function graphIdle(page: Page, id: string) {
  const g = page.getByTestId(id);
  if (await g.count()) await expect(g).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });
}

async function axeScan(page: Page, where: string, out: Finding[]) {
  // Let open/close animations finish, so colours are measured at their final opacity.
  await page.waitForTimeout(300);
  const result = await new AxeBuilder({ page }).analyze();
  for (const v of result.violations) {
    out.push({ where, id: v.id, impact: v.impact ?? 'unknown', help: v.help, targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) });
  }
}

const line = (f: Finding) => `[${f.impact}] ${f.where}: ${f.id} (${f.help}) at ${f.targets.join(', ')}`;

function report(findings: Finding[], testInfo: TestInfo) {
  const text = findings.length ? findings.map(line).join('\n') : 'No findings.';
  void testInfo.attach('axe-findings', { body: text, contentType: 'text/plain' });
  console.log(`\naxe (${testInfo.project.name}, ${testInfo.title}):\n${text}`);
}
