import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

test('a folder with nothing to read says so on the start screen', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  const dir = testInfo.outputPath('notes');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'README.md'), '# Notes\n');
  writeFileSync(join(dir, 'todo.txt'), 'nothing here\n');
  await page.getByTestId('folder-input').setInputFiles(dir);
  const notice = page.getByTestId('empty-folder');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Nothing to read in notes');
  await expect(notice).toContainText('settings.gradle');
  // Opening a real project clears it.
  await openFolder(page, fixture('mini-app'));
  await page.getByTestId('project-actions').click();
  await page.getByRole('menuitem', { name: 'Open another project' }).click();
  await expect(page.getByTestId('empty-folder')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a folder without Gradle build scripts gets its own screen', async ({ page }, testInfo) => {
  const errors = await openApp(page);
  const dir = testInfo.outputPath('sources');
  mkdirSync(join(dir, 'src/main/java/com/example'), { recursive: true });
  writeFileSync(join(dir, 'src/main/java/com/example/Main.java'), 'package com.example;\nclass Main {}\n');
  writeFileSync(join(dir, 'src/main/java/com/example/Util.kt'), 'package com.example\nobject Util\n');
  writeFileSync(join(dir, 'src/main/AndroidManifest.xml'), '<manifest/>\n');
  await page.getByTestId('folder-input').setInputFiles(dir);
  const screen = page.getByTestId('no-gradle');
  await expect(screen).toBeVisible();
  await expect(screen).toContainText('No Gradle project found in sources');
  const found = page.getByTestId('no-gradle-found');
  await expect(found).toContainText('Java');
  await expect(found).toContainText('Kotlin');
  await expect(found).toContainText('Android manifests');
  await expect(page.getByTestId('pick-another')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Map your Android project' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an error while drawing shows the crash screen, not a blank page', async ({ page }, testInfo) => {
  await openApp(page);
  await openFolder(page, fixture('mini-app'));
  await page.getByTestId('project-actions').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-snapshot').click()]);
  const file = testInfo.outputPath('snapshot.json');
  await download.saveAs(file);
  // A damaged snapshot that passes the checks on load but breaks the module tree.
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  snap.model.modules[0].path = 42;
  writeFileSync(file, JSON.stringify(snap));

  await expect(page.getByRole('menu')).toBeHidden();
  await page.getByTestId('project-actions').click();
  await page.getByRole('menuitem', { name: 'Open another project' }).click();
  await page.getByTestId('snapshot-input').setInputFiles(file);
  const crash = page.getByTestId('crash-screen');
  await expect(crash).toBeVisible();
  await expect(crash).toContainText('Something went wrong');
  await expect(page.getByTestId('crash-message')).not.toBeEmpty();
  await page.getByText('Details', { exact: true }).click();
  await expect(crash.locator('pre')).toContainText(/CodeBuddy \d+\.\d+\.\d+/);
  await page.getByTestId('crash-home').click();
  await expect(page.getByRole('heading', { name: 'Map your Android project' })).toBeVisible();
});
