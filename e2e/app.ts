import { expect, type Page } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** CODEBUDDY_URL runs the suite against another copy, e.g. a downloaded release file or a served one. */
export const APP_URL =
  process.env.CODEBUDDY_URL ?? pathToFileURL(fileURLToPath(new URL('../dist/index.html', import.meta.url))).href;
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

export const ossFixture = (name: string) => fileURLToPath(new URL(`../test/fixtures/oss/${name}`, import.meta.url));

/** Uploads a folder through the folder input (works in every engine) and waits for the laid-out graph. */
export async function openFolder(page: Page, dir: string) {
  await page.getByTestId('folder-input').setInputFiles(dir);
  await expect(page.getByTestId('workspace')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('module-graph')).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });
}
