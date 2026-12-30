import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
});

test('small laptop screen (1024 × 600): everything stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.click('[data-preset="Full HD"]');
  // tools go to two columns instead of being cut off
  await expect(page.getByTestId('toolbar')).toHaveClass(/two/);
  const fits = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('.app > *, .main > *, .dock, .toolbar, .pgroup, .swatch-pair')) {
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${el.className} ${r.right}x${r.bottom}`);
    }
    return out;
  });
  expect(fits).toEqual([]);
  // the Layers panel still shows its layer
  await expect(page.locator('[data-layer="Background"]')).toBeInViewport();
  // the whole document is visible (fitted), not cut off
  const status = await page.getByTestId('statusbar').innerText();
  expect(status).toContain('1920 px × 1080 px');
});

test('Crop tool: drag a box, Enter crops, Ctrl+Z restores', async ({ page }) => {
  await page.click('[data-preset="Full HD"]');
  await page.keyboard.press('c');
  await expect(page.getByTestId('options-bar')).toContainText('Crop');
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.move(vp.x + vp.width * 0.3, vp.y + vp.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(vp.x + vp.width * 0.6, vp.y + vp.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  const status = page.getByTestId('statusbar');
  await expect(status).toContainText('Cropped to');
  await expect(status).not.toContainText('1920 px × 1080 px');
  await page.keyboard.press('Control+z');
  await expect(status).toContainText('1920 px × 1080 px');
});

test('Phase 3 tools are available in the toolbar', async ({ page }) => {
  for (const id of ['lasso', 'crop', 'eyedropper']) await expect(page.locator(`[data-tool="${id}"]`)).toBeVisible();
  await expect(page.locator('[data-tool="lasso"] ~ .unavail')).toHaveCount(0);
  await expect(page.locator('[data-tool="crop"] ~ .unavail')).toHaveCount(0);
});
