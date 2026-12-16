import { expect, test } from '@playwright/test';
import { fixture, openApp } from './app';

test('loads from file:// with no errors', async ({ page }) => {
  const errors = await openApp(page);
  expect(page.url()).toMatch(/^file:\/\//);
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('system check: worker, inlined wasm grammars and ELK layout all work', async ({ page, browserName }) => {
  const errors = await openApp(page);
  await page.getByRole('button', { name: 'System check' }).click();
  const list = page.getByTestId('self-check');
  await expect(list.locator('[data-check="layout"]')).toBeVisible({ timeout: 30_000 });
  for (const id of ['folder-upload', 'worker', 'parser-java', 'parser-kotlin', 'layout']) {
    await expect(list.locator(`[data-check="${id}"]`), id).toHaveAttribute('data-status', 'pass');
  }
  await expect(list.locator('[data-check="folder-picker"]')).toHaveAttribute(
    'data-status',
    browserName === 'chromium' ? 'pass' : 'unavailable',
  );
  expect(errors).toEqual([]);
});

test('folder upload lists the files the analysis reads, skipping build/ and .gradle/', async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId('folder-input').setInputFiles(fixture('mini-app'));
  await expect(page.getByTestId('scan-status')).toContainText('relevant files');
  const count = (kind: string) => page.getByTestId('scan-counts').locator(`[data-kind="${kind}"] dd`);
  await expect(count('kotlin')).toHaveText('1');
  await expect(count('java')).toHaveText('1');
  await expect(count('gradle-kts')).toHaveText('3');
  await expect(count('gradle-groovy')).toHaveText('1');
  await expect(count('version-catalog')).toHaveText('1');
  expect(errors).toEqual([]);
});

test('theme starts light and toggles to dark', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});
