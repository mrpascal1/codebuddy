import { expect, test, type Page } from '@playwright/test';
import { fixture, openApp, openFolder } from './app';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

const LINKS: Record<string, string> = {
  github: 'https://github.com/mrpascal1',
  linkedin: 'https://www.linkedin.com/in/shahidans/',
  globe: 'https://www.shahidraza.me',
  mail: 'mailto:ansarishahid640@gmail.com',
  x: 'https://x.com/ShahidAnsari110',
  instagram: 'https://www.instagram.com/shahidraza._/',
};

async function checkDialog(page: Page) {
  const dialog = page.getByTestId('about-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Shahid Raza Ansari' })).toBeVisible();
  await expect(dialog).toContainText('Software Engineer · Kotlin, Java, compilers & dev tooling');
  await expect(dialog).toContainText('How CodeBuddy is built');
  // The photo is embedded, so it loads from file:// with no network.
  const photo = page.getByTestId('about-photo');
  await expect(photo).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(256);
  for (const [icon, href] of Object.entries(LINKS)) {
    const link = page.getByTestId(`about-link-${icon}`);
    await expect(link, icon).toHaveAttribute('href', href);
    if (icon === 'mail') await expect(link).not.toHaveAttribute('target');
    else {
      await expect(link, icon).toHaveAttribute('target', '_blank');
      await expect(link, icon).toHaveAttribute('rel', 'noopener noreferrer');
    }
  }
  await expect(page.getByTestId('about-source')).toHaveAttribute('href', 'https://github.com/mrpascal1/codebuddy');
}

test('About the developer: header button, Home credit, workspace and palette', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit mouse clicks time out in this environment; covered by the keyboard test below.');
  const errors = await openApp(page);

  await page.getByRole('button', { name: 'About the developer' }).click();
  await checkDialog(page);
  await shot(page, 'about-light');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();

  await page.getByTestId('about-credit').click();
  await expect(page.getByTestId('about-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();

  await page.getByTestId('about-credit-top').click();
  await expect(page.getByTestId('about-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();

  await openFolder(page, fixture('insights'));
  await page.getByRole('button', { name: 'About the developer' }).click();
  await expect(page.getByTestId('about-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Search modules, classes, libraries, actions…').fill('about');
  await page.getByRole('option', { name: 'About the developer' }).click();
  await checkDialog(page);
  expect(errors).toEqual([]);
});

test('About the developer: keyboard only', async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId('about-credit').focus();
  await page.keyboard.press('Enter');
  await checkDialog(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();
  await expect(page.getByTestId('about-credit')).toBeFocused();

  await page.getByTestId('about-credit-top').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('about-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about-dialog')).toBeHidden();
  await expect(page.getByTestId('about-credit-top')).toBeFocused();
  expect(errors).toEqual([]);
});
