import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
  await page.click('[data-preset="Full HD"]');
});

test('Save writes a .pstudio file that opens again with its layers', async ({ page }) => {
  for (let i = 0; i < 2; i++) await page.getByTestId('new-layer').click();
  await page.locator('[data-layer="Layer 1"]').click();
  await page.locator('[data-layer="Layer 2"]').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+g');
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(download.suggestedFilename()).toMatch(/\.pstudio$/);
  const file = await download.path();
  await expect(page.getByTestId('statusbar')).toContainText('Saved');
  // open it again through the file input
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file!);
  await expect(page.locator('[data-doc-tab]')).toHaveCount(2);
  await expect(page.locator('[data-group="Group 1"]')).toBeVisible();
  await expect(page.locator('[data-layer="Layer 2"]')).toBeVisible();
});

test('Export As writes JPEG, TIFF, GIF and PDF', async ({ page }) => {
  for (const [fmt, ext, magic] of [['jpg', 'jpg', 'ffd8ff'], ['tif', 'tif', '49492a00'], ['gif', 'gif', '474946383961'], ['pdf', 'pdf', '255044462d'], ['bmp', 'bmp', '424d']] as const) {
    await page.keyboard.press('Control+Alt+Shift+w');
    await expect(page.getByTestId('export-dialog')).toBeVisible();
    await page.getByTestId('export-format').selectOption(fmt);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('dialog-ok').click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    const bytes = await (await import('node:fs/promises')).readFile((await download.path())!);
    expect(bytes.subarray(0, magic.length / 2).toString('hex')).toBe(magic);
    await expect(page.getByTestId('export-dialog')).toHaveCount(0);
  }
});

test('closing a document with unsaved changes asks first', async ({ page }) => {
  await page.getByTestId('new-layer').click();
  await page.keyboard.press('Control+w');
  await expect(page.getByTestId('unsaved-dialog')).toBeVisible();
  await page.getByTestId('unsaved-cancel').click();
  await expect(page.locator('[data-doc-tab]')).toHaveCount(1);
  await page.keyboard.press('Control+w');
  await page.getByTestId('unsaved-discard').click();
  await expect(page.locator('[data-doc-tab]')).toHaveCount(0);
});
