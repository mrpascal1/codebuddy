import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};
const settled = (page: Page, id: string) => expect(page.getByTestId(id)).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });

test('Insights: cycles drawn on the graphs, metrics and colour by metric', async ({ page, browserName }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('insights'));
  await expect(page.getByTestId('status-cycles')).toHaveText('1 module cycle · 1 package cycle');
  // Both arrows of :core:x ↔ :core:y are red.
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-cycle-links', '2');
  const all = await page.getByTestId('module-graph').getAttribute('data-nodes');

  await page.keyboard.press('5');
  await expect(page.getByTestId('tab-insights')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('cycle')).toHaveCount(1);
  await expect(page.getByTestId('cycle')).toContainText(':core:x→:core:y→:core:x');
  await shot(page, `insights-cycles-${browserName}`);

  // Show the module cycle on its own, then everything again.
  await page.getByTestId('show-cycle').click();
  await expect(page.getByTestId('tab-modules')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('cycle-bar')).toContainText('Cycle of 2 modules');
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-nodes', '2');
  await settled(page, 'module-graph');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cycle-bar')).toBeHidden();
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-nodes', all!);

  // Package and class cycles open in the Code view.
  await page.keyboard.press('5');
  await page.getByTestId('cycle-level-package').click();
  await expect(page.getByTestId('cycle')).toContainText('Cheapest to break');
  await page.getByTestId('show-cycle').click();
  await expect(page.getByTestId('code-view')).toHaveAttribute('data-level', 'package');
  await expect(page.getByTestId('code-graph')).toHaveAttribute('data-nodes', '2');
  await expect(page.getByTestId('code-graph')).toHaveAttribute('data-cycle-links', '2');
  await page.keyboard.press('5');
  await page.getByTestId('cycle-level-class').click();
  await expect(page.getByTestId('cycle')).toHaveCount(3);

  // Metrics: the critical path and a sortable table; a row selects the module.
  await page.getByTestId('insights-metrics').click();
  await expect(page.getByTestId('longest-chain').getByRole('button')).toHaveText([':app', ':feature:a', ':feature:b', ':core:x']);
  await expect(page.getByTestId('module-metrics').getByTestId('metrics-row')).toHaveCount(6);
  await page.getByTestId('module-metrics').getByTestId('metrics-row').filter({ hasText: ':core:x' }).first().click();
  await expect(page.getByTestId('module-details')).toHaveAttribute('data-module', ':core:x');
  await expect(page.getByTestId('module-metrics-facts')).toContainText('In a cycle of 2 modules');
  await page.getByRole('button', { name: 'Fan-in' }).click();
  await expect(page.getByTestId('module-metrics').getByTestId('metrics-row').first()).toHaveAttribute('data-id', ':core:x');
  await page.getByTestId('metrics-level-packages').click();
  await expect(page.getByTestId('package-metrics').getByTestId('metrics-row').first()).toBeVisible();
  await shot(page, `insights-metrics-${browserName}`);

  // Colour the module graph by a metric.
  await page.keyboard.press('1');
  await page.getByTestId('color-by').click();
  await page.getByRole('option', { name: 'Fan-in' }).click();
  await page.getByTestId('legend').getByRole('button', { name: 'Legend' }).click();
  await expect(page.getByTestId('metric-legend')).toContainText('Colour: fan-in');
  await expect(page.getByTestId('metric-legend')).toContainText('0');
  await expect(page.getByTestId('legend')).toContainText('Part of a cycle');
  await settled(page, 'module-graph');
  await shot(page, `insights-color-${browserName}`);
  expect(errors).toEqual([]);
});

test('Insights: rules from a template, the JSON editor, rules files and the snapshot', async ({ page, browserName }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('insights'));
  await page.getByTestId('tab-insights').click();
  await page.getByTestId('insights-rules').click();
  await expect(page.getByTestId('rules-empty')).toBeVisible();

  // A template opens in the editor with a live preview of what it matches.
  await page.getByTestId('add-rule').first().click();
  await page.getByTestId('rule-template').filter({ hasText: 'Features don’t depend on other features' }).click();
  const editor = page.getByTestId('rule-editor');
  await expect(editor.getByTestId('rule-preview').first()).toHaveText('Matches 2 modules: :feature:a, :feature:b');
  await editor.getByTestId('rule-save').click();
  await expect(editor).toBeHidden();
  await expect(page.getByTestId('rule')).toHaveCount(1);
  await expect(page.getByTestId('rule-count')).toHaveText('1 break');
  await page.getByTestId('rule-breaks-toggle').click();
  await expect(page.getByTestId('rule').getByTestId('problem')).toContainText(':feature:a depends on :feature:b');

  // A blank rule: errors until it has patterns.
  await page.getByTestId('add-rule').click();
  await page.getByTestId('blank-rule-imports').click();
  await editor.getByTestId('rule-name').fill('Domain is plain Kotlin');
  await editor.getByTestId('rule-save').click();
  await expect(editor.getByTestId('rule-errors')).toContainText('"from" must be a list of patterns.');
  await editor.getByTestId('rule-from').fill('**.domain.**');
  await editor.getByTestId('rule-to').fill('android.**');
  await expect(editor.getByTestId('rule-preview').nth(1)).toContainText('android.content');
  await editor.getByTestId('rule-save').click();
  await expect(page.getByTestId('rule')).toHaveCount(2);
  await expect(editor).toBeHidden();
  await shot(page, `insights-rules-${browserName}`);

  // Turning a rule off removes its breaks from Problems.
  await page.keyboard.press('6');
  await expect(page.getByTestId('problem-category-rules')).toContainText('2');
  await page.keyboard.press('5');
  await page.getByTestId('rule-enabled').first().click();
  await page.keyboard.press('6');
  await expect(page.getByTestId('problem-category-rules')).toContainText('1');

  // The JSON editor: broken JSON is refused, valid JSON replaces the list.
  await page.keyboard.press('5');
  await page.getByTestId('rules-json').click();
  const text = page.getByTestId('rules-json-text');
  await text.fill('[{"kind":"layers"}]');
  await page.getByTestId('rules-json-apply').click();
  await expect(page.getByTestId('rules-json-errors')).toContainText('"layers" needs at least two layers');
  await text.fill(JSON.stringify([{ id: 'only', name: 'Only core below features', kind: 'module-deps', from: [':feature:**'], mode: 'only', to: [':core:**'] }]));
  await page.getByTestId('rules-json-apply').click();
  await expect(page.getByTestId('rules-json-dialog')).toBeHidden();
  await expect(page.getByTestId('rule-title')).toHaveText(['Only core below features']);
  await expect(page.getByTestId('rule-count')).toHaveText('Passes');

  // Rules files: export, then import the same file (it replaces, never duplicates).
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-rules').click()]);
  expect(download.suggestedFilename()).toBe('insights-codebuddy-rules.json');
  const rulesPath = testInfo.outputPath('rules.json');
  await download.saveAs(rulesPath);
  const saved = JSON.parse(readFileSync(rulesPath, 'utf8'));
  expect(saved.format).toBe('codebuddy-rules');
  saved.rules.push({ id: 'lib', name: 'No Retrofit', kind: 'module-libraries', from: [':feature:**'], to: ['com.squareup.retrofit2:*'] });
  writeFileSync(rulesPath, JSON.stringify(saved));
  await page.getByTestId('rules-file-input').setInputFiles(rulesPath);
  await expect(page.getByTestId('rule-title')).toHaveText(['Only core below features', 'No Retrofit']);

  // Rules travel in the saved analysis.
  await page.getByTestId('project-actions').click();
  const [snap] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-snapshot').click()]);
  const snapPath = testInfo.outputPath('snapshot.json');
  await snap.saveAs(snapPath);
  expect(JSON.parse(readFileSync(snapPath, 'utf8')).settings.rules).toHaveLength(2);
  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByTestId('project-actions').click();
  await page.getByRole('menuitem', { name: 'Open another project' }).click();
  await page.getByTestId('snapshot-input').setInputFiles(snapPath);
  await expect(page.getByTestId('workspace')).toBeVisible();
  await page.getByTestId('tab-insights').click();
  await page.getByTestId('insights-rules').click();
  await expect(page.getByTestId('rule-title')).toHaveText(['Only core below features', 'No Retrofit']);
  await expect(page.getByTestId('rule-count').nth(1)).toHaveText('2 breaks');
  expect(errors).toEqual([]);
});

test('Problems: DI health checks by category, with jumps into the DI graph', async ({ page, browserName }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('insights'));
  await page.keyboard.press('6');
  await expect(page.getByTestId('problem-category-di')).toContainText('6');
  await expect(page.getByTestId('problem-category-cycles')).toContainText('2');
  // Only DI problems.
  for (const c of ['build', 'code', 'cycles']) {
    const t = page.getByTestId(`problem-category-${c}`);
    if (await t.count()) await t.click();
  }
  await expect(page.getByTestId('problem')).toHaveCount(6);
  await expect(page.getByTestId('problem').filter({ hasText: 'Clock is bound 2 times in SingletonComponent' })).toHaveCount(1);
  await expect(page.getByTestId('problem').filter({ hasText: 'Repo (in SingletonComponent) needs Screen' })).toHaveCount(1);
  await expect(page.getByTestId('problem').filter({ hasText: 'Ping → Pong → Ping' })).toHaveCount(1);
  await shot(page, `problems-di-${browserName}`);

  // The missing type opens in the DI graph with what asks for it.
  await page.getByTestId('problem').filter({ hasText: 'No provider found for Gone' }).getByTestId('problem-link').first().click();
  await expect(page.getByTestId('tab-di')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('di-details')).toHaveAttribute('data-node', 'm:com.ex.app.Gone');
  await expect(page.getByTestId('focus-bar')).toBeVisible();
  await expect(page.getByTestId('di-graph')).toHaveAttribute('data-nodes', '2');
  expect(errors).toEqual([]);
});
