import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const diGraph = (page: Page) => page.getByTestId('di-graph');
async function settled(page: Page) {
  await expect(diGraph(page)).toHaveAttribute('data-busy', 'false', { timeout: 60_000 });
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test('DI view: containers, bindings, missing providers and the jumps between tabs', async ({ page, browserName }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('di-graph'));
  await expect(page.getByTestId('status-di')).toContainText('DI bindings');
  await expect(page.getByTestId('status-di')).toContainText('2 without a provider');

  await page.keyboard.press('3');
  await expect(page.getByTestId('tab-di')).toHaveAttribute('data-state', 'active');
  await settled(page);
  await expect(page.getByTestId('di-view')).toHaveAttribute('data-level', 'containers');
  await expect(page.getByTestId('di-frameworks')).toHaveText('Dagger / Hilt · Koin');
  // Hilt's four components plus two modules, the Koin module and its startKoin; the test module is hidden.
  await expect(diGraph(page)).toHaveAttribute('data-nodes', '8');
  await shot(page, `di-containers-${browserName}`);

  // A module from the tree: its details and "show its bindings".
  await page.getByTestId('di-filter').fill('DataModule');
  await expect(page.getByRole('listbox', { name: 'Matching containers' }).getByRole('option')).toHaveCount(1);
  await page.getByRole('listbox', { name: 'Matching containers' }).getByRole('option').first().click();
  const details = page.getByTestId('di-details');
  await expect(details).toContainText('Dagger / Hilt module');
  await expect(details).toContainText('installed in');
  await details.getByTestId('di-show-bindings').click();
  await expect(page.getByTestId('di-view')).toHaveAttribute('data-level', 'bindings');
  await expect(page.getByTestId('di-scope')).toContainText('DataModule');
  await settled(page);

  // The binding and the line behind each need.
  await page.getByTestId('di-filter').fill('HomeViewModel');
  await page.getByRole('listbox', { name: 'Matching bindings' }).getByRole('option').first().click();
  await expect(details).toContainText('@HiltViewModel');
  const need = details.getByTestId('di-need').filter({ hasText: 'repository' });
  await expect(need).toContainText('UserRepository');
  await need.getByRole('button', { name: 'Show where it is asked for' }).click();
  await expect(need).toContainText('HomeViewModel.kt:11');
  await expect(details.getByTestId('di-need').filter({ hasText: 'SavedStateHandle' })).toContainText('Provided by Hilt');
  await settled(page);
  await shot(page, `di-bindings-${browserName}`);

  // Every binding at once: missing providers are drawn and explained.
  await page.getByTestId('di-scope').getByRole('button', { name: 'Show everything' }).click();
  await settled(page);
  const all = Number(await diGraph(page).getAttribute('data-nodes'));

  // Framework-provided types (Context, SavedStateHandle) appear behind the filter switch.
  await page.getByTestId('filters').click();
  await page.getByTestId('show-di-builtins').click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => Number(await diGraph(page).getAttribute('data-nodes'))).toBe(all + 2);
  await settled(page);
  await shot(page, `di-all-${browserName}`);

  await page.getByTestId('di-filter').fill('MainActivity');
  await page.getByRole('listbox', { name: 'Matching bindings' }).getByRole('option').first().click();
  const tracker = details.getByTestId('di-need').filter({ hasText: 'Tracker' });
  await expect(tracker).toContainText('No provider found in the project');

  // Jump to the class in the Code tab and back through its DI section.
  await page.getByTestId('di-filter').fill('DefaultUserRepository');
  await page.getByRole('listbox', { name: 'Matching bindings' }).getByRole('option').first().click();
  await details.getByTestId('di-show-class').click();
  await expect(page.getByTestId('tab-code')).toHaveAttribute('data-state', 'active');
  const classDi = page.getByTestId('class-di');
  await expect(classDi).toContainText('@Inject constructor');
  await classDi.getByRole('button', { name: 'DefaultUserRepository' }).click();
  await expect(page.getByTestId('tab-di')).toHaveAttribute('data-state', 'active');
  await expect(details).toContainText('Needed by 1');
  expect(errors).toEqual([]);
});

test('a project without dependency injection gets an empty state', async ({ page }) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('composite'));
  await page.getByTestId('tab-di').click();
  await expect(page.getByTestId('di-none')).toBeVisible();
  expect(errors).toEqual([]);
});
