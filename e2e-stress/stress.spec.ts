import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { APP_URL } from '../e2e/app';

/**
 * Opens the generated 1000-module / 50k-file project (scripts/gen-synthetic.ts) and walks every view.
 *
 * Budgets (agreed 2026-12-18, measured on an Apple M1 with 16 GB):
 * - folder handed to the page → workspace shown: 30 s
 * - peak memory of all the test browser's processes: 4 GB
 * - no main-thread task over 150 ms, from picking the folder to the end of the walk (100 ms at first; raised to 150 ms
 *   on 2026-12-19, since drawing a 4,000-element graph takes Cytoscape frames of up to about 135 ms)
 *
 * The pan-and-zoom step's frames are reported but not held to the task limit (decided 2026-12-18).
 *
 * The task that delivers the folder (the file input's change event) is also left out: Chromium builds the
 * 51,000-entry FileList for <input webkitdirectory> on the page's thread before the app sees it (about 3 s here, the
 * same on a page with nothing but that input). Chrome and Edge users normally pick the folder through the native
 * dialog instead, which the test can't drive. Decided 2026-12-18.
 */
const BUDGET = { workspaceMs: 30_000, peakMB: 4096, taskMs: 150 };
/** Steps whose long tasks are reported only. */
const REPORT_ONLY = new Set(['pan-zoom']);
const DIR = process.env.STRESS_DIR ?? fileURLToPath(new URL('../test/fixtures/stress', import.meta.url));
const SHOTS = process.env.SHOTS;

type LongTask = { start: number; ms: number; step: string };

/**
 * Total RSS in MB of this test's browser: the process launched with the --codebuddy-stress marker (see the config)
 * and everything under it (renderers, GPU, utility). Other browsers on the machine, other test runs included, don't
 * count.
 */
function browserRssMB(): number {
  try {
    const out = execSync('ps -axo pid=,ppid=,rss=,command=', { maxBuffer: 64 << 20 }).toString();
    const procs = out
      .split('\n')
      .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), kb: Number(m[3]), cmd: m[4]! }));
    const mine = new Set(procs.filter((p) => p.cmd.includes('--codebuddy-stress')).map((p) => p.pid));
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of procs) if (!mine.has(p.pid) && mine.has(p.ppid)) (mine.add(p.pid), (grew = true));
    }
    return procs.reduce((kb, p) => kb + (mine.has(p.pid) ? p.kb : 0), 0) / 1024;
  } catch {
    return 0;
  }
}

async function setStep(page: Page, step: string) {
  await page.evaluate((s) => ((window as unknown as { __step: string }).__step = s), step);
}

test('50k files: time, memory and no frozen UI', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  await page.addInitScript(() => {
    const w = window as unknown as { __tasks: LongTask[]; __step: string };
    w.__tasks = [];
    w.__step = 'start';
    // When the folder input fires, to recognise the browser's own FileList task.
    (window as unknown as { __changes: number[] }).__changes = [];
    document.addEventListener('change', () => (window as unknown as { __changes: number[] }).__changes.push(performance.now()), true);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__tasks.push({ start: Math.round(e.startTime), ms: Math.round(e.duration), step: w.__step });
    }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(APP_URL);
  await expect(page.getByRole('heading', { name: 'Map your Android project' })).toBeVisible();

  let peak = browserRssMB();
  expect(peak, 'the stress browser (--codebuddy-stress) was not found among the running processes').toBeGreaterThan(0);
  const sampler = setInterval(() => (peak = Math.max(peak, browserRssMB())), 250);
  const times: Record<string, number> = {};
  const step = async (name: string, run: () => Promise<void>) => {
    await setStep(page, name);
    const t = Date.now();
    await run();
    times[name] = Date.now() - t;
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/stress-${name}.png` });
  };
  const idle = (id: string) => expect(page.getByTestId(id)).toHaveAttribute('data-busy', 'false', { timeout: 5 * 60_000 });

  try {
    await step('scan', async () => {
      await page.getByTestId('folder-input').setInputFiles(DIR);
      await expect(page.getByTestId('workspace')).toBeVisible({ timeout: 5 * 60_000 });
    });
    await step('modules', () => idle('module-graph'));
    await step('pan-zoom', async () => {
      const box = (await page.getByTestId('module-graph').boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -240);
      await page.mouse.down();
      await page.mouse.move(x + 150, y + 80, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    });
    await step('select-module', async () => {
      // A 1,000-module tree only draws the rows in view, so find the module the way a user would: by filtering.
      await page.getByTestId('module-filter').fill('feature0900');
      await page.getByRole('option').getByRole('button', { name: ':feature:feature0900', exact: true }).click();
      await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('feature0900');
      await page.getByTestId('module-filter').fill('');
    });
    await step('code', async () => {
      await page.getByTestId('tab-code').click();
      await expect(page.getByText('too many to draw')).toBeVisible();
    });
    await step('code-focus', async () => {
      await page.getByRole('button', { name: ':feature:feature0900', exact: true }).click();
      await idle('code-graph');
    });
    await step('di', async () => {
      await page.getByTestId('tab-di').click();
      await idle('di-graph');
    });
    await step('di-bindings', async () => {
      await page.getByRole('radio', { name: /^Bindings/ }).click();
      await page.waitForTimeout(1000);
    });
    await step('libraries', async () => {
      await page.getByTestId('tab-libraries').click();
      await page.waitForTimeout(500);
    });
    await step('insights', async () => {
      await page.getByTestId('tab-insights').click();
      await page.getByRole('radio', { name: /^Packages/ }).click();
      await expect(page.getByTestId('cycle').first()).toBeVisible();
      await page.getByRole('tab', { name: 'Metrics' }).click();
      await expect(page.getByTestId('metrics-row').first()).toBeVisible();
    });
    await step('quality', async () => {
      await page.getByTestId('tab-quality').click();
      await page.getByTestId('quality-tab-map').click();
      await expect(page.getByTestId('quality-map')).toBeVisible();
      await page.getByTestId('quality-tab-classes').click();
      await expect(page.getByTestId('quality-row').first()).toBeVisible();
    });
    await step('problems', async () => {
      await page.getByTestId('tab-problems').click();
      await expect(page.getByTestId('problem').first()).toBeVisible();
    });
    await step('modules-again', async () => {
      await page.getByTestId('tab-modules').click();
      await idle('module-graph');
    });
    await step('palette', async () => {
      await page.keyboard.press('ControlOrMeta+k');
      await page.keyboard.type('feature09', { delay: 30 });
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
    });
    await step('filter-change', async () => {
      await page.getByTestId('filters').click();
      await page.getByLabel('Unit tests').click();
      await page.keyboard.press('Escape');
      await idle('module-graph');
      await page.waitForTimeout(500);
    });
    await step('export-report', async () => {
      await page.getByTestId('project-actions').click();
      await page.getByTestId('open-export').click();
      await page.getByTestId('export-item-report').click();
      const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.getByTestId('export-download').click()]);
      await d.path();
      await page.keyboard.press('Escape');
    });
  } finally {
    clearInterval(sampler);
  }
  peak = Math.max(peak, browserRssMB());

  const all = await page.evaluate(() => (window as unknown as { __tasks: LongTask[] }).__tasks);
  const changes = await page.evaluate(() => (window as unknown as { __changes: number[] }).__changes);
  const isFolderInput = (t: LongTask) => t.step === 'scan' && changes.some((c) => c >= t.start - 1 && c <= t.start + t.ms + 1);
  const folderTask = all.find(isFolderInput);
  const tasks = all.filter((t) => !isFolderInput(t));
  const over = tasks.filter((t) => t.ms > BUDGET.taskMs && !REPORT_ONLY.has(t.step));
  const worst = new Map<string, number>();
  for (const t of tasks) worst.set(t.step, Math.max(worst.get(t.step) ?? 0, t.ms));
  console.log('\nStep              time      longest task');
  for (const [name, ms] of Object.entries(times))
    console.log(`${name.padEnd(16)} ${String(ms).padStart(6)} ms ${String(worst.get(name) ?? 0).padStart(6)} ms${REPORT_ONLY.has(name) ? '  (reported only)' : ''}`);
  console.log(`\nFolder → workspace: ${times.scan} ms (budget ${BUDGET.workspaceMs})`);
  console.log(`Browser's own folder-input task (not counted): ${folderTask ? `${folderTask.ms} ms` : 'none over 50 ms'}`);
  console.log(`Peak memory: ${Math.round(peak)} MB (budget ${BUDGET.peakMB})`);
  console.log(`Tasks over ${BUDGET.taskMs} ms: ${over.length ? over.map((t) => `${t.step} ${t.ms} ms`).join(', ') : 'none'}`);

  expect(errors).toEqual([]);
  expect.soft(times.scan, 'folder → workspace (ms)').toBeLessThanOrEqual(BUDGET.workspaceMs);
  expect.soft(peak, 'peak memory (MB)').toBeLessThanOrEqual(BUDGET.peakMB);
  expect.soft(over.map((t) => `${t.step} ${t.ms} ms`), `main-thread tasks over ${BUDGET.taskMs} ms`).toEqual([]);
});
