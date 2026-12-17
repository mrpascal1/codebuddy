import { expect, test } from '@playwright/test';
import { openApp } from './app';

test('loads from file:// with no errors', async ({ page }) => {
  const errors = await openApp(page);
  // CODEBUDDY_URL may point at a served copy (the GitHub Pages one); otherwise it must be file://.
  if (!process.env.CODEBUDDY_URL) expect(page.url()).toMatch(/^file:\/\//);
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

test('theme starts light and toggles to dark', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});
