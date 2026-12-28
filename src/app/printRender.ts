/**
 * Rasteriser shared by the page view, print preview and exports, so what you see is what prints.
 */
import {
  frameRects, framePxBoxes, imageRectInFrame, pageSizeMm, pageSizePx, buildPdf, streamDeflate, setPngDpi, layoutGuidesPx, frameName,
  PSDocument, type PrintLayout, type RectMm,
} from '@engine/index';
import { getPrintBitmap } from './printImages';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Draw every frame's image. `pxPerMm` scales mm to device pixels; `ox/oy` offset the page origin.
 * When `pixelBoxes` is given, clipping uses the integer edge-rounded boxes (export path).
 */
export function drawFrames(ctx: Ctx, l: PrintLayout, pxPerMm: number, ox = 0, oy = 0, pixelBoxes = false) {
  const rects = frameRects(l);
  const boxes = pixelBoxes ? framePxBoxes(l, pxPerMm * 25.4) : null;
  l.frames.forEach((frame, i) => {
    const bmp = getPrintBitmap(frame.image?.imageId);
    const fr = rects[i]!;
    const ir = imageRectInFrame(frame, fr);
    if (!bmp || !ir) return;
    ctx.save();
    ctx.beginPath();
    if (boxes) { const b = boxes[i]!; ctx.rect(ox + b.x0, oy + b.y0, b.x1 - b.x0, b.y1 - b.y0); }
    else ctx.rect(ox + fr.x * pxPerMm, oy + fr.y * pxPerMm, fr.w * pxPerMm, fr.h * pxPerMm);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, ox + (fr.x + ir.x) * pxPerMm, oy + (fr.y + ir.y) * pxPerMm, ir.w * pxPerMm, ir.h * pxPerMm);
    ctx.restore();
  });
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** Whole page at `dpi`, white paper. */
export function renderPage(l: PrintLayout, dpi = l.dpi): HTMLCanvasElement {
  const { w, h } = pageSizePx(l, dpi);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  drawFrames(ctx, l, dpi / 25.4, 0, 0, true);
  return c;
}

/** The layout with only frame `i`'s image left in it. */
const onlyFrame = (l: PrintLayout, i: number): PrintLayout => ({ ...l, frames: l.frames.map((f, j) => (j === i ? f : { ...f, image: null })) });

/** Raster of one frame exactly covering its integer pixel box (white paper behind, unless `transparent`). */
function renderFrameRaster(l: PrintLayout, i: number, dpi: number, transparent = false) {
  const box = framePxBoxes(l, dpi)[i]!;
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  if (!transparent) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
  drawFrames(ctx, onlyFrame(l, i), dpi / 25.4, -box.x0, -box.y0, true);
  return { box, width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

export async function exportPdfBytes(l: PrintLayout, title: string): Promise<Uint8Array> {
  const pg = pageSizeMm(l);
  const rects = frameRects(l);
  const images: { rectMm: RectMm; width: number; height: number; pixels: Uint8ClampedArray; channels: 4 }[] = [];
  l.frames.forEach((frame, i) => {
    if (!frame.image) return;
    const r = renderFrameRaster(l, i, l.dpi);
    images.push({ rectMm: rects[i]!, width: r.width, height: r.height, pixels: r.data, channels: 4 });
  });
  return buildPdf([{ widthMm: pg.w, heightMm: pg.h, images }], streamDeflate, { title });
}

/**
 * The page as a layered document: a white "Paper" layer and one layer per placed
 * image, the size of its frame (transparent where the image doesn't cover it), plus
 * guides at the margins and frame edges. Uses the same rasteriser as PDF/PNG export.
 */
export function buildPrintDocument(l: PrintLayout, dpi = l.dpi): PSDocument {
  const { w, h } = pageSizePx(l, dpi);
  const doc = new PSDocument({
    name: `PhotoStudio-${l.paper}-${l.orientation}`, width: w, height: h, resolution: dpi,
    colorMode: 'RGB', bitDepth: 8, background: 'white',
  });
  doc.layers[0]!.name = 'Paper';
  l.frames.forEach((frame, i) => {
    if (!frame.image) return;
    const r = renderFrameRaster(l, i, dpi, true);
    if (r.width < 1 || r.height < 1) return;
    const layer = doc.createRasterLayer(`Image ${i + 1} · ${frameName(l, i)} – ${frame.image.name}`, { x: r.box.x0, y: r.box.y0, width: r.width, height: r.height });
    layer.pixels.set(r.data);
    doc.layers.push(layer);
  });
  doc.guides = layoutGuidesPx(l, dpi).map((g, k) => ({ id: `print-guide-${k + 1}`, ...g }));
  doc.activeLayerId = doc.layers[doc.layers.length - 1]!.id;
  return doc;
}
export async function exportPrintPsdBytes(l: PrintLayout, dpi = l.dpi): Promise<Uint8Array> {
  const psd = await import('@engine/psd/psd');
  return psd.exportPsdBytes(buildPrintDocument(l, dpi));
}

export async function exportPngBytes(l: PrintLayout, dpi: number): Promise<Uint8Array> {
  const c = renderPage(l, dpi);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('PNG encoding failed (page too large for this device?)');
  return setPngDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
}


/** A one-page PDF holding a raster that fills a page of the given physical size. */
export async function pdfFromCanvas(c: HTMLCanvasElement, wMm: number, hMm: number, title: string): Promise<Uint8Array> {
  const data = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  return buildPdf([{ widthMm: wMm, heightMm: hMm, images: [{ rectMm: { x: 0, y: 0, w: wMm, h: hMm }, width: c.width, height: c.height, pixels: data, channels: 4 }] }], streamDeflate, { title });
}