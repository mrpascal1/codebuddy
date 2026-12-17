import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const codeGraph = (page: import('@playwright/test').Page) => page.getByTestId('code-graph');
async function settled(page: import('@playwright/test').Page) {
  await expect(codeGraph(page)).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });
}

test('code view: packages, classes and the evidence behind each reference', async ({ page }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('code-graph'));
  await expect(page.getByTestId('status-bar')).toContainText('source files');

  await page.keyboard.press('2');
  await settled(page);
  await expect(codeGraph(page)).toHaveAttribute('data-nodes', '5');
  await expect(page.getByTestId('level-class')).toContainText('12');

  // Find a class from the tree search: the view narrows to its package at class level.
  await page.getByTestId('code-filter').fill('HomeViewModel');
  await page.getByRole('listbox', { name: 'Matching classes' }).getByRole('option').first().click();
  const details = page.getByTestId('code-details');
  await expect(details).toContainText('com.ex.feature.home.HomeViewModel');
  await expect(page.getByTestId('code-scope')).toContainText(':feature:home');
  await settled(page);

  // Its use of UserRepository, with the line it was written on.
  const row = details.getByRole('listitem').filter({ hasText: 'UserRepository' }).first();
  await row.getByRole('button', { name: 'Show the references' }).click();
  await expect(row).toContainText('HomeViewModel.kt:9');
  await expect(row).toContainText('private val repo: UserRepository');

  // Outside packages are listed, not guessed.
  await details.getByRole('tab', { name: /Outside/ }).click();
  await expect(details).toContainText('androidx.lifecycle');

  // Jump to the used class; then focus the graph on it.
  await details.getByRole('tab', { name: /Uses/ }).click();
  await row.getByRole('button', { name: 'UserRepository' }).click();
  await expect(details).toContainText('com.ex.data.UserRepository');
  await details.getByRole('button', { name: 'Focus graph on this class' }).click();
  await settled(page);
  await expect(page.getByText('Both directions')).toBeVisible();
  const focused = Number(await codeGraph(page).getAttribute('data-nodes'));
  expect(focused).toBeGreaterThan(1);

  // Outside packages can be drawn.
  await page.keyboard.press('Escape');
  await page.getByTestId('level-package').click();
  await settled(page);
  const before = Number(await codeGraph(page).getAttribute('data-nodes'));
  await page.getByTestId('filters').click();
  await page.getByTestId('show-external').click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => Number(await codeGraph(page).getAttribute('data-nodes'))).toBeGreaterThan(before);
  await settled(page);
  expect(errors).toEqual([]);
});

test('module link shows the code that uses it, and problems list unused and undeclared dependencies', async ({ page }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('code-graph'));

  await page.getByRole('tree', { name: 'Module tree' }).getByRole('button', { name: 'home', exact: true }).click();
  const module = page.getByTestId('module-details');
  await expect(module).toContainText('files');
  await module.getByTestId('show-module-code').click();
  await expect(page.getByTestId('code-scope')).toContainText(':feature:home');
  await page.keyboard.press('1');

  await page.getByTestId('tab-problems').click();
  const problems = page.getByTestId('problems-view');
  await expect(problems).toContainText('Possibly unused');
  await expect(problems).toContainText(':core:ui');
  expect(errors).toEqual([]);
});

test('command palette finds a class', async ({ page }) => {
  await openApp(page);
  await openFolder(page, fixture('code-graph'));
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Search modules, classes, libraries, actions…').fill('MainActiv');
  await page.getByRole('option', { name: /MainActivity/ }).click();
  await expect(page.getByTestId('code-details')).toContainText('com.ex.app.MainActivity');
  await expect(page.getByTestId('tab-code')).toHaveAttribute('data-state', 'active');
});

test('a saved analysis keeps the code graph', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('code-graph'));
  await page.getByTestId('project-actions').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-snapshot').click()]);
  const file = testInfo.outputPath('snapshot.json');
  await download.saveAs(file);
  expect(JSON.parse(readFileSync(file, 'utf8')).model.code.classes.length).toBeGreaterThan(10);

  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByTestId('project-actions').click();
  await page.getByRole('menuitem', { name: 'Open another project' }).click();
  await page.getByTestId('snapshot-input').setInputFiles(file);
  await expect(page.getByTestId('workspace')).toBeVisible();
  await page.getByTestId('tab-code').click();
  await settled(page);
  await expect(codeGraph(page)).toHaveAttribute('data-nodes', '5');
  expect(errors).toEqual([]);
});
