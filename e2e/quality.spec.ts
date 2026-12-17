import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

/** Mouse position on the map canvas, from a `x,y` attribute the map publishes. */
async function mapPoint(page: Page, attr: 'data-probe' | 'data-container') {
  const map = page.getByTestId('quality-map');
  await expect(map).not.toHaveAttribute(attr, '');
  const [x, y] = (await map.getAttribute(attr))!.split(',').map(Number);
  const box = (await map.boundingBox())!;
  return { x: box.x + x!, y: box.y + y! };
}

test('Quality: overview, maps, class table, inspector and thresholds', async ({ page, browserName }, testInfo) => {
  const errors = await openApp(page);
  await openFolder(page, fixture('quality'));

  // Overview: one deliberately bad class.
  await page.keyboard.press('6');
  await expect(page.getByTestId('tab-quality')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('quality-highly')).toHaveText('1');
  await expect(page.getByTestId('quality-problematic')).toHaveText('1');
  for (const a of ['coupling', 'complexity', 'cohesion', 'size']) await expect(page.getByTestId(`quality-dist-${a}`)).toBeVisible();
  await expect(page.getByTestId('quality-worst-row').first()).toContainText('God');
  await shot(page, `quality-overview-${browserName}`);

  // Its details: levels, the metric chart and the methods by complexity.
  await page.getByTestId('quality-worst-row').first().click();
  const details = page.getByTestId('quality-details');
  await expect(details.getByRole('heading', { name: 'God' })).toBeVisible();
  await expect(details).toContainText('Highly problematic');
  await expect(details.getByTestId('quality-metric-chart').getByRole('listitem')).toHaveCount(11);
  await expect(details.getByTestId('quality-method')).toHaveCount(16);
  await expect(details.getByTestId('quality-method').first()).toContainText('God.java:');

  // Map: treemap, hover tooltip, click to select, click a module to zoom, breadcrumb back.
  await page.getByTestId('quality-tab-map').click();
  const map = page.getByTestId('quality-map');
  await expect(map).toHaveAttribute('data-kind', 'treemap');
  await expect(map).toHaveAttribute('data-root', 'root');
  const big = await mapPoint(page, 'data-probe');
  await page.mouse.move(big.x, big.y);
  await expect(page.getByTestId('quality-tooltip')).toContainText('God');
  await expect(page.getByTestId('quality-tooltip')).toContainText('lines');
  await shot(page, `quality-treemap-${browserName}`);
  await page.getByTestId('quality-tab-overview').click();
  await page.getByTestId('quality-tab-map').click();
  await page.mouse.click(big.x, big.y);
  await expect(details.getByRole('heading', { name: 'God' })).toBeVisible();
  await page.mouse.click(...Object.values(await mapPoint(page, 'data-container')) as [number, number]);
  await expect(map).toHaveAttribute('data-root', /^m:/);
  await expect(page.getByTestId('quality-breadcrumb')).toContainText(':');
  await page.getByTestId('quality-breadcrumb').getByRole('button', { name: 'quality' }).click();
  await expect(map).toHaveAttribute('data-root', 'root');

  // The keyboard: arrows pick a part, Enter opens it, Backspace goes back up.
  await map.locator('canvas').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(map).toHaveAttribute('data-root', /^m:/);
  await page.keyboard.press('Backspace');
  await expect(map).toHaveAttribute('data-root', 'root');

  // The other two maps.
  for (const kind of ['sunburst', 'circles'] as const) {
    await page.getByTestId(`quality-map-${kind}`).click();
    await expect(map).toHaveAttribute('data-kind', kind);
    const p = await mapPoint(page, 'data-probe');
    await page.mouse.move(p.x, p.y);
    await expect(page.getByTestId('quality-tooltip')).toBeVisible();
    await shot(page, `quality-${kind}-${browserName}`);
  }

  // Colour by another attribute: the legend says so.
  await page.getByTestId('quality-color-by').click();
  await page.getByRole('option', { name: 'Coupling', exact: true }).click();
  await expect(page.getByTestId('quality-legend')).toContainText('Colour: Coupling');

  // Classes: sort, filter, problematic only, nested rows.
  await page.getByTestId('quality-tab-classes').click();
  const rows = page.getByTestId('quality-row');
  await expect(rows).toHaveCount(25); // 26 production classes, Screen.Row folded under Screen
  await page.getByTestId('quality-sort-loc').click();
  await expect(rows.first()).toContainText('God');
  await page.getByTestId('quality-filter').fill('Dep');
  await expect(rows).toHaveCount(16);
  await page.getByTestId('quality-filter').fill('');
  await page.getByTestId('quality-row').filter({ hasText: 'Screen' }).getByTestId('quality-row-toggle').click();
  await expect(page.getByTestId('quality-row').filter({ hasText: /^Row/ })).toHaveCount(1);
  await page.getByTestId('quality-problematic-only').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('God');
  await shot(page, `quality-classes-${browserName}`);
  await page.getByTestId('quality-problematic-only').click();

  // Problems lists it, and jumps back to it.
  await page.keyboard.press('7');
  await expect(page.getByTestId('problem-category-quality')).toContainText('1');
  const problem = page.getByTestId('problem').filter({ hasText: 'God is high in coupling' });
  await expect(problem).toHaveCount(1);
  await problem.getByTestId('problem-link').click();
  await expect(page.getByTestId('tab-quality')).toHaveAttribute('data-state', 'active');
  await expect(details.getByRole('heading', { name: 'God' })).toBeVisible();

  // To the code graph and back.
  await details.getByTestId('quality-open-code').click();
  await expect(page.getByTestId('tab-code')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('code-quality')).toContainText('Very high');
  await page.getByTestId('code-open-quality').click();
  await expect(page.getByTestId('tab-quality')).toHaveAttribute('data-state', 'active');
  await expect(details.getByRole('heading', { name: 'God' })).toBeVisible();

  // Thresholds: a stricter-to-reach LCOM4 band leaves nothing highly problematic, and is saved.
  await page.getByTestId('quality-thresholds').click();
  const dialog = page.getByTestId('thresholds-dialog');
  await shot(page, `quality-thresholds-${browserName}`);
  for (const [i, v] of [[3, '80'], [2, '70'], [1, '60'], [0, '50']] as const) await dialog.getByTestId(`threshold-lcom4-${i}`).fill(v);
  await dialog.getByTestId('threshold-cbo-1').fill('1');
  await expect(dialog.getByTestId('threshold-cbo').getByRole('alert')).toContainText('Not applied');
  await dialog.getByTestId('threshold-cbo-1').fill('10');
  await expect(dialog.getByTestId('threshold-cbo').getByRole('alert')).toHaveCount(0);
  await dialog.getByTestId('thresholds-done').click();
  await page.getByTestId('quality-tab-overview').click();
  await expect(page.getByTestId('quality-highly')).toHaveText('0');
  await page.keyboard.press('7');
  await expect(page.getByTestId('problem-category-quality')).toHaveCount(0);

  await page.getByTestId('project-actions').click();
  const [snap] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-snapshot').click()]);
  const snapPath = testInfo.outputPath('snapshot.json');
  await snap.saveAs(snapPath);
  const saved = JSON.parse(readFileSync(snapPath, 'utf8'));
  expect(saved.version).toBe(5);
  expect(saved.settings.thresholds).toEqual({ lcom4: [50, 60, 70, 80] });
  expect(saved.model.code.quality.length).toBeGreaterThan(25);

  // Reset brings the defaults back.
  await expect(page.getByRole('menu')).toBeHidden();
  await page.keyboard.press('6');
  await page.getByTestId('quality-thresholds').click();
  await dialog.getByTestId('thresholds-reset').click();
  await expect(dialog.getByTestId('threshold-lcom4-0')).toHaveValue('2');
  await dialog.getByTestId('thresholds-done').click();
  await expect(page.getByTestId('quality-highly')).toHaveText('1');
  expect(errors).toEqual([]);
});
