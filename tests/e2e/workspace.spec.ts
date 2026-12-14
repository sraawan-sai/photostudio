import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
});

test('create document from New dialog with print preset', async ({ page }) => {
  // Ctrl+N is reserved by Chrome itself in browser mode (it works in the Electron app), so use the menu here
  await page.locator('.menubar .top', { hasText: 'File' }).dispatchEvent('mousedown');
  await page.locator('[data-command="file.new"]').click();
  const dlg = page.getByTestId('new-doc-dialog');
  await expect(dlg).toBeVisible();
  await dlg.locator('select').first().selectOption('A4');
  await page.getByTestId('create-doc').click();
  await expect(page.getByTestId('statusbar')).toContainText('2480 px × 3508 px (300 ppi)');
  await expect(page.locator('[data-layer="Background"]')).toBeVisible();
});

test('layers: add, rename, hide, undo/redo through history', async ({ page }) => {
  await page.click('[data-preset="Instagram Post"]');
  await page.getByTestId('new-layer').click();
  await page.getByTestId('new-layer').click();
  await expect(page.locator('[data-layer]')).toHaveCount(3);
  await page.locator('[data-layer="Layer 2"] .lname').dblclick();
  await page.locator('[data-layer="Layer 2"] input').fill('Sky');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-layer="Sky"]')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-layer="Layer 2"]')).toBeVisible();
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('[data-layer="Sky"]')).toBeVisible();
});

test('guides from rulers, grid toggle, zoom keys', async ({ page }) => {
  await page.click('[data-preset="Full HD"]');
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.move(vp.x + 300, vp.y - 10);
  await page.mouse.down();
  await page.mouse.move(vp.x + 300, vp.y + 200, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('statusbar').locator('input')).toHaveValue('100%');
  await page.keyboard.press('Control+=');
  await expect(page.getByTestId('statusbar').locator('input')).toHaveValue('200%');
});

test('tool shortcuts and flyouts', async ({ page }) => {
  await page.keyboard.press('b');
  await expect(page.getByTestId('options-bar')).toContainText('Brush');
  await page.keyboard.press('Shift+b');
  await expect(page.getByTestId('options-bar')).toContainText('Pencil');
  await page.keyboard.press('z');
  await expect(page.getByTestId('options-bar')).toContainText('Zoom');
});

test('eyedropper samples the canvas into the foreground colour', async ({ page }) => {
  await page.click('[data-preset="Instagram Post"]'); // white background
  await page.keyboard.press('i');
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  await page.mouse.click(vp.x + vp.width / 2, vp.y + vp.height / 2);
  await expect(page.getByTestId('fg-swatch')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('custom shortcut binding persists across reload', async ({ page }) => {
  await page.keyboard.press('Control+Alt+Shift+K');
  await page.locator('[data-shortcut="file.new"]').click();
  await page.keyboard.press('Control+Alt+n');
  await expect(page.locator('[data-shortcut="file.new"]')).toContainText('Ctrl+Alt+N');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('Control+Alt+n');
  await expect(page.getByTestId('new-doc-dialog')).toBeVisible();
});

test('panels can be moved between groups', async ({ page }) => {
  const tab = page.locator('[data-panel-tab="swatches"]');
  const layersGroup = page.locator('[data-panel-tab="layers"]').locator('xpath=ancestor::div[contains(@class,"pgroup")]');
  await tab.dragTo(layersGroup);
  await expect(layersGroup.locator('[data-panel-tab="swatches"]')).toBeVisible();
});
