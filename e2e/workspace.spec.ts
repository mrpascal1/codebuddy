import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixture, openApp, openFolder, ossFixture } from './app';

test('analyzes a Groovy multi-module project and explains its dependencies', async ({ page }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('legacy-groovy'));

  await expect(page.getByTestId('project-name')).toHaveText('legacy');
  const graph = page.getByTestId('module-graph');
  await expect(graph).toHaveAttribute('data-nodes', '3');
  await expect(graph).toHaveAttribute('data-links', '3');

  // Select :lib from the module tree; the inspector explains its api dependency on :data.
  await page.getByRole('tree', { name: 'Module tree' }).getByRole('button', { name: 'lib', exact: true }).click();
  const details = page.getByTestId('module-details');
  await expect(details).toHaveAttribute('data-module', ':lib');
  await details.getByRole('button', { name: 'Show where this is declared' }).first().click();
  await expect(details).toContainText('lib/build.gradle');
  await expect(details).toContainText("api project(':data')");

  // Flavor filter: :app -> :data only exists for the free flavor.
  await page.getByTestId('filters').click();
  await page.getByLabel('Flavor').click();
  await page.getByRole('option', { name: 'paid' }).click();
  await page.keyboard.press('Escape');
  await expect(graph).toHaveAttribute('data-links', '2');

  await page.getByTestId('tab-libraries').click();
  await expect(page.getByTestId('libraries-view')).toContainText('com.jakewharton.timber:timber');
  await page.getByTestId('tab-problems').click();
  await expect(page.getByTestId('problems-view')).toBeVisible();
  expect(errors).toEqual([]);
});

test('command palette jumps to a module', async ({ page }) => {
  await openApp(page);
  await openFolder(page, fixture('legacy-groovy'));
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Search modules, classes, libraries, actions…').fill(':data');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('module-details')).toHaveAttribute('data-module', ':data');
});

test('saves the analysis as JSON and opens it again without the folder', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('composite'));
  const nodes = await page.getByTestId('module-graph').getAttribute('data-nodes');

  await page.getByTestId('project-actions').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-snapshot').click()]);
  expect(download.suggestedFilename()).toMatch(/^composite-codebuddy-\d{4}-\d{2}-\d{2}\.json$/);
  const file = testInfo.outputPath('snapshot.json');
  await download.saveAs(file);
  expect(JSON.parse(readFileSync(file, 'utf8')).format).toBe('codebuddy-snapshot');

  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByTestId('project-actions').click();
  await page.getByRole('menuitem', { name: 'Open another project' }).click();
  await page.getByTestId('snapshot-input').setInputFiles(file);
  await expect(page.getByTestId('workspace')).toBeVisible();
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-nodes', nodes!);
  await expect(page.getByTestId('status-bar')).toContainText('Saved analysis from');
  expect(errors).toEqual([]);
});

test('rejects a JSON file that is not a snapshot', async ({ page }, testInfo) => {
  await openApp(page);
  const file = testInfo.outputPath('other.json');
  writeFileSync(file, '{"hello":1}');
  await page.getByTestId('snapshot-input').setInputFiles(file);
  await expect(page.getByText('This file is not a CodeBuddy snapshot.')).toBeVisible();
});

test('Now in Android: module graph through convention plugins', async ({ page }) => {
  test.skip(!existsSync(ossFixture('nowinandroid')), 'run npm run fixtures first');
  const errors = await openApp(page);
  await openFolder(page, ossFixture('nowinandroid'));
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-nodes', '35');
  await page.getByTestId('module-filter').fill('foryou:impl');
  await page.getByRole('listbox', { name: 'Matching modules' }).getByRole('button').first().click();
  const details = page.getByTestId('module-details');
  await expect(details).toHaveAttribute('data-module', ':feature:foryou:impl');
  await expect(details).toContainText(':core:ui');
  await expect(details).toContainText('via convention');
  expect(errors).toEqual([]);
});
