import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.waitForLoadState('networkidle');
  await page.click('[data-preset="Full HD"]');
  for (let i = 0; i < 3; i++) await page.getByTestId('new-layer').click();
});

const row = (page: import('@playwright/test').Page, name: string) => page.locator(`[data-layer="${name}"]`);

test('Ctrl-click and Shift-click select several layers', async ({ page }) => {
  await row(page, 'Layer 1').click();
  await row(page, 'Layer 3').click({ modifiers: ['Control'] });
  await expect(row(page, 'Layer 1')).toHaveAttribute('data-selected', 'true');
  await expect(row(page, 'Layer 3')).toHaveAttribute('data-selected', 'true');
  await expect(row(page, 'Layer 2')).not.toHaveAttribute('data-selected', 'true');
  // Shift-click from the active layer (Layer 3) down to Layer 1 takes in Layer 2
  await row(page, 'Layer 1').click({ modifiers: ['Shift'] });
  await expect(row(page, 'Layer 2')).toHaveAttribute('data-selected', 'true');
  // a plain click goes back to one layer
  await row(page, 'Layer 2').click();
  await expect(page.locator('[data-layer][data-selected="true"]')).toHaveCount(1);
});

test('group, collapse, ungroup, with undo', async ({ page }) => {
  await row(page, 'Layer 1').click();
  await row(page, 'Layer 2').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+g');
  const group = page.locator('[data-group="Group 1"]');
  await expect(group).toBeVisible();
  await expect(page.getByTestId('statusbar')).toContainText('Grouped 2 layers');
  // closing the group hides its layers in the panel
  await group.getByTestId('group-twisty').click();
  await expect(row(page, 'Layer 1')).toHaveCount(0);
  await expect(row(page, 'Layer 3')).toBeVisible();
  await group.getByTestId('group-twisty').click();
  await expect(row(page, 'Layer 1')).toBeVisible();
  // hiding the group dims its layers
  await group.locator('.eye').click();
  await expect(row(page, 'Layer 2')).toHaveClass(/dimmed/);
  await group.locator('.eye').click();
  // ungroup, then undo puts the group back
  await group.click();
  await page.keyboard.press('Control+Shift+g');
  await expect(group).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(group).toBeVisible();
});

test('link layers from the panel button; Ctrl+E merges the selected layers', async ({ page }) => {
  await row(page, 'Layer 1').click();
  await row(page, 'Layer 3').click({ modifiers: ['Control'] });
  await page.getByTestId('link-layers').click();
  await expect(row(page, 'Layer 1').locator('.linked')).toBeVisible();
  await expect(row(page, 'Layer 3').locator('.linked')).toBeVisible();
  await expect(row(page, 'Layer 2').locator('.linked')).toHaveCount(0);
  await row(page, 'Layer 1').click();
  await row(page, 'Layer 2').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+e');
  await expect(page.locator('[data-layer]')).toHaveCount(3); // Background, Layer 1 (merged), Layer 3
  await expect(row(page, 'Layer 2')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-layer]')).toHaveCount(4);
});

test('delete several selected layers at once', async ({ page }) => {
  await row(page, 'Layer 2').click();
  await row(page, 'Layer 3').click({ modifiers: ['Control'] });
  await page.getByTestId('delete-layer').click();
  await expect(page.locator('[data-layer]')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-layer]')).toHaveCount(4);
});
