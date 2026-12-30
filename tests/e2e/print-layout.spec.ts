/**
 * Phase 1 acceptance: A4 image arrangement.
 * Exports are verified from the actual downloaded files (PDF parsed + inflated, PNG decoded).
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const RED = 'tests/fixtures/red-landscape.png';
const BLUE = 'tests/fixtures/blue-portrait.png';

async function openPrint(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.getByTestId('home-print').click();
  await expect(page.getByTestId('print-bar')).toBeVisible();
}
async function loadBoth(page: Page) {
  // one multi-file pick fills the frames in order (the picker opens on frame 1)
  await page.getByTestId('print-file').setInputFiles([RED, BLUE]);
  await expect(page.getByTestId('image-props')).toContainText('blue-portrait.png'); // last placed is selected
  await page.getByTestId('select-frame-0').first().click();
  await expect(page.getByTestId('image-props')).toContainText('red-landscape.png');
}
async function download(page: Page, testId: string): Promise<Buffer> {
  const dl = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  return readFileSync(await (await dl).path());
}

interface PdfImg { w: number; h: number; rgb: Buffer }
function parsePdf(buf: Buffer) {
  const text = buf.toString('latin1');
  const media = /\/MediaBox \[([^\]]+)\]/.exec(text)![1]!.split(' ').map(Number);
  const placements = [...text.matchAll(/q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im(\d) Do Q/g)].map((m) => ({ w: +m[1]!, h: +m[2]!, x: +m[3]!, y: +m[4]!, im: +m[5]! }));
  const images: PdfImg[] = [];
  const re = /\/Subtype \/Image \/Width (\d+) \/Height (\d+)[^]*?\/Length (\d+) >>\nstream\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    images.push({ w: +m[1]!, h: +m[2]!, rgb: inflateSync(buf.subarray(start, start + +m[3]!)) });
  }
  return { media, placements, images };
}
const px = (img: PdfImg, x: number, y: number) => { const i = (y * img.w + x) * 3; return [img.rgb[i]!, img.rgb[i + 1]!, img.rgb[i + 2]!]; };
const isRedish = (c: number[]) => c[0]! > 150 && c[2]! < 100;
const isBlueish = (c: number[]) => c[2]! > 150 && c[0]! < 100;
const MM = 72 / 25.4;

test('defaults: A4 portrait, two horizontal halves of exactly 210 × 148.5 mm, no margins, zero gap', async ({ page }) => {
  await openPrint(page);
  await expect(page.getByTestId('frame-dims-0')).toContainText('210 × 148.5 mm at x 0, y 0');
  await expect(page.getByTestId('frame-dims-1')).toContainText('210 × 148.5 mm at x 0, y 148.5');
  await expect(page.getByTestId('print-dimensions')).toContainText('Page 210 × 297 mm (2480 × 3508 px)');
  await expect(page.getByTestId('edge-status')).toContainText('Edge-to-edge: no gap, no overlap');
  await expect(page.getByTestId('margin-top')).toHaveValue('0');
  await expect(page.getByTestId('gap')).toHaveValue('0');
});

test('PDF export: A4 at 300 DPI, two images touching edge-to-edge with no gap or overlap', async ({ page }) => {
  await openPrint(page);
  await loadBoth(page);
  const pdf = parsePdf(await download(page, 'export-pdf'));
  expect(pdf.media[2]).toBeCloseTo(210 * MM, 3);
  expect(pdf.media[3]).toBeCloseTo(297 * MM, 3);
  expect(pdf.placements).toHaveLength(2);
  const [top, bottom] = pdf.placements.sort((a, b) => b.y - a.y);
  // each exactly 210 × 148.5 mm
  for (const p of [top!, bottom!]) { expect(p.w).toBeCloseTo(210 * MM, 3); expect(p.h).toBeCloseTo(148.5 * MM, 3); expect(p.x).toBe(0); }
  expect(bottom!.y).toBe(0);
  expect(top!.y).toBeCloseTo(bottom!.y + bottom!.h, 4); // touching: no gap, no overlap
  expect(top!.y + top!.h).toBeCloseTo(297 * MM, 3);
  // 300 DPI rasters: 2480 × 1754 each, the two together are exactly 3508 rows
  expect(pdf.images.map((i) => [i.w, i.h])).toEqual([[2480, 1754], [2480, 1754]]);
  const [im0, im1] = pdf.images;
  // fill mode: frames fully covered — every edge pixel is image, not paper
  for (const x of [0, 1240, 2479]) {
    expect(isRedish(px(im0!, x, 0))).toBe(true);
    expect(isRedish(px(im0!, x, 1753))).toBe(true);
    expect(isBlueish(px(im1!, x, 0))).toBe(true);
    expect(isBlueish(px(im1!, x, 1753))).toBe(true);
  }
});

test('PNG export: 2480 × 3508 at 300 DPI, seam between row 1753 and 1754, no white rows', async ({ page }) => {
  await openPrint(page);
  await loadBoth(page);
  const png = await download(page, 'export-png');
  // pHYs = 300 DPI (11811 px/m)
  const i = png.indexOf('pHYs');
  expect(i).toBeGreaterThan(0);
  expect(png.readUInt32BE(i + 4)).toBe(11811);
  const res = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0);
    const col = g.getImageData(0, 0, 1, bmp.height).data, mid = g.getImageData(1240, 0, 1, bmp.height).data;
    const kind = (d: Uint8ClampedArray, y: number) => {
      const r = d[y * 4]!, g = d[y * 4 + 1]!, b = d[y * 4 + 2]!;
      return r > 240 && g > 240 && b > 240 ? 'w' : r > 150 && b < 100 && g < 100 ? 'r' : b > 150 && r < 100 ? 'b' : 'x';
    };
    const rows = (d: Uint8ClampedArray) => Array.from({ length: bmp.height }, (_, y) => kind(d, y)).join('');
    return { w: bmp.width, h: bmp.height, left: rows(col), mid: rows(mid) };
  }, png.toString('base64'));
  expect(res.w).toBe(2480); expect(res.h).toBe(3508);
  // left edge is pure background colour of each image: exactly 1754 red rows then 1754 blue rows
  expect(res.left).toBe('r'.repeat(1754) + 'b'.repeat(1754));
  // centre column passes through image content; it must never show paper (white) and must switch at the seam
  expect(res.mid).not.toContain('w');
  expect(res.mid[1753]).toBe('r');
  expect(res.mid[1754]).toBe('b');
});

test('landscape + vertical halves, custom 8.55 mm margins', async ({ page }) => {
  await openPrint(page);
  await page.getByTestId('orient-landscape').click();
  await page.getByTestId('split-vertical').click();
  await expect(page.getByTestId('frame-dims-0')).toContainText('148.5 × 210 mm');
  await expect(page.getByTestId('frame-dims-1')).toContainText('148.5 × 210 mm at x 148.5, y 0');
  await page.getByTestId('margins-855').click();
  await expect(page.getByTestId('frame-dims-0')).toContainText('139.95 × 192.9 mm at x 8.55, y 8.55');
  await expect(page.getByTestId('frame-dims-1')).toContainText('139.95 × 192.9 mm at x 148.5, y 8.55');
  await expect(page.getByTestId('edge-status')).toContainText('no gap');
  await loadBoth(page);
  const pdf = parsePdf(await download(page, 'export-pdf'));
  expect(pdf.media[2]).toBeCloseTo(297 * MM, 3);
  const [l, r] = pdf.placements.sort((a, b) => a.x - b.x);
  expect(l!.x).toBeCloseTo(8.55 * MM, 3);
  expect(l!.x + l!.w).toBeCloseTo(r!.x, 4);
  expect(r!.x + r!.w).toBeCloseTo((297 - 8.55) * MM, 3);
  expect(l!.y).toBeCloseTo(8.55 * MM, 3);
});

test('custom margin entry, fit/fill/crop, exact mm size, align and centre', async ({ page }) => {
  await openPrint(page);
  await page.getByTestId('margin-top').fill('8.55');
  await page.getByTestId('margin-top').press('Enter');
  await expect(page.getByTestId('margin-left')).toHaveValue('8.55'); // linked by default
  await expect(page.getByTestId('frame-dims-0')).toContainText('192.9 × 139.95 mm');
  await page.getByTestId('margins-none').click();
  await loadBoth(page);
  await page.getByTestId('select-frame-0').click();
  // red image is 3:2; frame is 210 × 148.5
  await page.getByTestId('mode-fit').click();
  await expect(page.getByTestId('img-h')).toHaveValue('140'); // 210 / 1.5
  await expect(page.getByTestId('img-w')).toHaveValue('210');
  await page.getByTestId('mode-fill').click();
  await expect(page.getByTestId('img-h')).toHaveValue('148.5');
  await expect(page.getByTestId('img-w')).toHaveValue('222.75'); // aspect preserved
  await page.getByTestId('img-w').fill('120');
  await page.getByTestId('img-w').press('Enter');
  await expect(page.getByTestId('img-h')).toHaveValue('80');
  await expect(page.getByTestId('mode-crop')).toHaveClass(/on/);
  await page.getByTitle('Align left').click();
  await expect(page.getByTestId('img-x')).toHaveValue('0');
  await page.getByTitle('Align bottom').click();
  await expect(page.getByTestId('img-y')).toHaveValue('68.5');
  await page.getByTestId('center-image').click();
  await expect(page.getByTestId('img-x')).toHaveValue('45');
  await expect(page.getByTestId('img-y')).toHaveValue('34.25');
});

test('drag-and-drop images, swap, distribute 50/50 and print preview', async ({ page }) => {
  await openPrint(page);
  const data = readFileSync(RED).toString('base64');
  const box = (await page.getByTestId('print-page').boundingBox())!;
  // drop onto the lower half
  const dt = await page.evaluateHandle((b64) => {
    const blob = new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], { type: 'image/png' });
    const d = new DataTransfer(); d.items.add(new File([blob], 'dropped.png', { type: 'image/png' })); return d;
  }, data);
  await page.getByTestId('print-page').dispatchEvent('drop', { dataTransfer: dt, clientX: box.x + box.width / 2, clientY: box.y + box.height * 0.75 });
  await expect(page.getByTestId('select-frame-1')).toHaveClass(/on/);
  await expect(page.getByTestId('image-props')).toContainText('dropped.png');
  await page.getByTestId('swap').click();
  await page.getByTestId('select-frame-0').click();
  await expect(page.getByTestId('image-props')).toContainText('dropped.png');
  // change split, then distribute back to exact 50/50
  await page.locator('[data-testid="page-settings"] input[type=number]').fill('60');
  await expect(page.getByTestId('frame-dims-0')).toContainText('210 × 178.2 mm');
  await page.getByTestId('exact-5050').click();
  await expect(page.getByTestId('frame-dims-0')).toContainText('210 × 148.5 mm');
  await page.getByTestId('print-preview-btn').click();
  await expect(page.getByTestId('print-preview')).toContainText('210 × 297 mm');
  const nat = await page.getByTestId('preview-image').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(nat[1]! / nat[0]!).toBeCloseTo(297 / 210, 2);
});

test('Save Layout keeps the pictures and settings; File › Open brings the layout back to change it', async ({ page }) => {
  await openPrint(page);
  await loadBoth(page);
  await page.getByTestId('select-frame-1').first().click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('save-layout').click();
  const file = await (await dl).path();
  expect((await dl).suggestedFilename()).toMatch(/layout\.pss$/);
  // start over: nothing on the page
  await page.reload();
  await page.locator('.menubar').waitFor();
  await page.getByTestId('home-print').click();
  await expect(page.locator('body')).not.toContainText('red-landscape.png');
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(file!);
  await expect(page.getByTestId('print-status')).toContainText('2 pictures');
  await page.getByTestId('select-frame-1').first().click();
  await expect(page.getByTestId('image-props')).toContainText('blue-portrait.png');
  // still a layout: the pictures can be swapped
  await page.getByTestId('select-frame-0').first().click();
  await expect(page.getByTestId('image-props')).toContainText('red-landscape.png');
});
