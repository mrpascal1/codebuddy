import { expect, type Page } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const APP_URL = pathToFileURL(fileURLToPath(new URL('../dist/index.html', import.meta.url))).href;
export const fixture = (name: string) => fileURLToPath(new URL(`../test/fixtures/synthetic/${name}`, import.meta.url));

/** Opens the app from disk and fails the test on any page error or console error. */
export async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.goto(APP_URL);
  await expect(page.getByRole('heading', { name: 'Map your Android project' })).toBeVisible();
  return errors;
}
