import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
  await page.click('[data-preset="Full HD"]');
  // a picture in the middle of the page, and an empty layer above it
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.menubar').getByText('File', { exact: true }).click();
  await page.getByText('Place Embedded…').click();
  await (await chooser).setFiles('tests/fixtures/red-landscape.png');
  await expect(page.locator('[data-layer="red-landscape"]')).toBeVisible();
  await page.getByTestId('new-layer').click();
  await page.keyboard.press('v');
});

test('Move tool: clicking a picture selects its layer (Auto-Select is on by default)', async ({ page }) => {
  await expect(page.locator('[data-layer="Layer 1"]')).toHaveAttribute('data-selected', 'true');
  const box = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('[data-layer="red-landscape"]')).toHaveAttribute('data-selected', 'true');
});

test('Move tool: right-click lists the layers under the pointer to pick one', async ({ page }) => {
  const box = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  const menu = page.getByTestId('layer-pick-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-layer-pick]')).toHaveText(['red-landscape', 'Background']); // the empty layer has no pixels here
  await menu.locator('[data-layer-pick="Background"]').click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[data-layer="Background"]')).toHaveAttribute('data-selected', 'true');
});
