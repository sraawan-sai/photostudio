/**
 * Print layout geometry. Everything is in millimetres (exact, unrounded).
 * Rasterisation converts mm → device pixels per *edge*, so frames that share an
 * edge in mm share the same pixel row/column: edge-to-edge, no gap, no overlap.
 */

export const MM_PER_INCH = 25.4;
export const PT_PER_MM = 72 / MM_PER_INCH;

export type Orientation = 'portrait' | 'landscape';
/** 'horizontal' = two horizontal sections stacked top/bottom; 'vertical' = side by side. */
export type SplitDirection = 'horizontal' | 'vertical';
export type FitMode = 'fit' | 'fill' | 'crop';
export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export interface Margins { top: number; right: number; bottom: number; left: number }
export interface RectMm { x: number; y: number; w: number; h: number }

export const PAPER_SIZES = {
  A4: { w: 210, h: 297 },
  A3: { w: 297, h: 420 },
  A5: { w: 148, h: 210 },
  Letter: { w: 215.9, h: 279.4 },
} as const;
export type PaperName = keyof typeof PAPER_SIZES;

export interface PlacedImage {
  /** id of the bitmap in the UI-side image registry */
  imageId: string;
  name: string;
  /** natural pixel size */
  pxW: number;
  pxH: number;
}

export interface Frame {
  id: string;
  image: PlacedImage | null;
  mode: FitMode;
  hAlign: HAlign;
  vAlign: VAlign;
  /** crop mode: drawn image rect relative to the frame's top-left, in mm */
  crop: RectMm | null;
}

export interface PrintLayout {
  paper: PaperName;
  orientation: Orientation;
  split: SplitDirection;
  /** share of the content area taken by the first frame (0.5 = exact 50/50) */
  ratio: number;
  /** gap between the two frames in mm (default 0 = touching) */
  gap: number;
  margins: Margins;
  dpi: number;
  frames: [Frame, Frame];
}

export function defaultFrame(id: string): Frame {
  return { id, image: null, mode: 'fill', hAlign: 'center', vAlign: 'middle', crop: null };
}

export function createA4Layout(orientation: Orientation = 'portrait', split: SplitDirection = 'horizontal'): PrintLayout {
  return {
    paper: 'A4', orientation, split, ratio: 0.5, gap: 0,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    dpi: 300,
    frames: [defaultFrame('frame-1'), defaultFrame('frame-2')],
  };
}

export function pageSizeMm(l: Pick<PrintLayout, 'paper' | 'orientation'>): { w: number; h: number } {
  const p = PAPER_SIZES[l.paper];
  return l.orientation === 'portrait' ? { w: p.w, h: p.h } : { w: p.h, h: p.w };
}

export function contentRect(l: PrintLayout): RectMm {
  const pg = pageSizeMm(l);
  const m = l.margins;
  return { x: m.left, y: m.top, w: pg.w - m.left - m.right, h: pg.h - m.top - m.bottom };
}

export function validateLayout(l: PrintLayout): string[] {
  const errs: string[] = [];
  const c = contentRect(l);
  const m = l.margins;
  if ([m.top, m.right, m.bottom, m.left, l.gap].some((v) => !Number.isFinite(v) || v < 0)) errs.push('Margins and gap must be zero or positive.');
  if (c.w <= 0 || c.h <= 0) errs.push('Margins leave no printable area.');
  const along = l.split === 'horizontal' ? c.h : c.w;
  if (along - l.gap <= 0) errs.push('Gap is larger than the printable area.');
  if (!(l.ratio > 0 && l.ratio < 1)) errs.push('Split ratio must be between 0 and 1.');
  if (!(l.dpi >= 72 && l.dpi <= 1200)) errs.push('Resolution must be between 72 and 1200 DPI.');
  return errs;
}

/** Frame boundaries along the split axis, in mm: [start1, end1, start2, end2]. */
function splitEdges(l: PrintLayout): { c: RectMm; e: [number, number, number, number] } {
  const c = contentRect(l);
  const start = l.split === 'horizontal' ? c.y : c.x;
  const len = l.split === 'horizontal' ? c.h : c.w;
  const end1 = start + (len - l.gap) * l.ratio;
  const start2 = end1 + l.gap;
  return { c, e: [start, end1, start2, start + len] };
}

/** The two frame rectangles in page mm. With gap 0, frame 1 ends exactly where frame 2 starts. */
export function frameRects(l: PrintLayout): [RectMm, RectMm] {
  const { c, e } = splitEdges(l);
  if (l.split === 'horizontal') {
    return [{ x: c.x, y: e[0], w: c.w, h: e[1] - e[0] }, { x: c.x, y: e[2], w: c.w, h: e[3] - e[2] }];
  }
  return [{ x: e[0], y: c.y, w: e[1] - e[0], h: c.h }, { x: e[2], y: c.y, w: e[3] - e[2], h: c.h }];
}

/**
 * Integer device-pixel boxes for both frames, rounded per edge from the *same* mm edge
 * values, so a shared edge lands on the same pixel boundary (no gap, no overlap).
 */
export function framePxBoxes(l: PrintLayout, dpi = l.dpi): [PxBox, PxBox] {
  const { c, e } = splitEdges(l);
  const px = (mm: number) => Math.round(mmToPx(mm, dpi));
  const a0 = px(e[0]), a1 = px(e[1]), b0 = px(e[2]), b1 = px(e[3]);
  if (l.split === 'horizontal') {
    const x0 = px(c.x), x1 = px(c.x + c.w);
    return [{ x0, x1, y0: a0, y1: a1 }, { x0, x1, y0: b0, y1: b1 }];
  }
  const y0 = px(c.y), y1 = px(c.y + c.h);
  return [{ x0: a0, x1: a1, y0, y1 }, { x0: b0, x1: b1, y0, y1 }];
}

export interface PxBox { x0: number; y0: number; x1: number; y1: number }

/**
 * Guides (in device pixels) for exporting a layout to a layered format: the
 * content-area edges when there are margins, and both edges of the split
 * (one line when the gap is 0). Same edge rounding as the frame pixel boxes.
 */
export function layoutGuidesPx(l: PrintLayout, dpi = l.dpi): { orientation: 'h' | 'v'; position: number }[] {
  const [a, b] = framePxBoxes(l, dpi);
  const pg = pageSizePx(l, dpi);
  const h = new Set<number>(), v = new Set<number>();
  // content edges (only where they are not the page edge)
  for (const y of [a.y0, l.split === 'horizontal' ? b.y1 : a.y1]) if (y > 0 && y < pg.h) h.add(y);
  for (const x of [a.x0, l.split === 'vertical' ? b.x1 : a.x1]) if (x > 0 && x < pg.w) v.add(x);
  // split edges
  if (l.split === 'horizontal') { h.add(a.y1); h.add(b.y0); } else { v.add(a.x1); v.add(b.x0); }
  return [
    ...[...h].sort((p, q) => p - q).map((position) => ({ orientation: 'h' as const, position })),
    ...[...v].sort((p, q) => p - q).map((position) => ({ orientation: 'v' as const, position })),
  ];
}

const hf = (a: HAlign) => (a === 'left' ? 0 : a === 'center' ? 0.5 : 1);
const vf = (a: VAlign) => (a === 'top' ? 0 : a === 'middle' ? 0.5 : 1);

/**
 * Where the image is drawn, relative to the frame's top-left (mm). The result may extend
 * beyond the frame (fill/crop); it is always clipped to the frame. Aspect ratio is preserved.
 */
export function imageRectInFrame(frame: Frame, frameRect: RectMm): RectMm | null {
  const img = frame.image;
  if (!img) return null;
  if (frame.mode === 'crop' && frame.crop) return { ...frame.crop };
  const sx = frameRect.w / img.pxW, sy = frameRect.h / img.pxH;
  const s = frame.mode === 'fit' ? Math.min(sx, sy) : Math.max(sx, sy);
  const w = img.pxW * s, h = img.pxH * s;
  return { x: (frameRect.w - w) * hf(frame.hAlign), y: (frameRect.h - h) * vf(frame.vAlign), w, h };
}

/** Visible part of the drawn image inside the frame (frame-relative mm). */
export function visibleRect(img: RectMm, frameRect: RectMm): RectMm {
  const x0 = Math.max(0, img.x), y0 = Math.max(0, img.y);
  const x1 = Math.min(frameRect.w, img.x + img.w), y1 = Math.min(frameRect.h, img.y + img.h);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Effective print resolution of the placed image (pixels per inch). */
export function effectivePpi(frame: Frame, frameRect: RectMm): number | null {
  const r = imageRectInFrame(frame, frameRect);
  if (!r || !frame.image) return null;
  return frame.image.pxW / (r.w / MM_PER_INCH);
}

// ---------- pure edits (return a new frame) ----------

export function setMode(frame: Frame, frameRect: RectMm, mode: FitMode): Frame {
  if (mode === 'crop') {
    const cur = imageRectInFrame(frame, frameRect);
    return { ...frame, mode, crop: cur };
  }
  return { ...frame, mode, crop: null };
}

/** Pan the image inside its frame (switches to crop mode). */
export function panImage(frame: Frame, frameRect: RectMm, dxMm: number, dyMm: number): Frame {
  const cur = imageRectInFrame(frame, frameRect);
  if (!cur) return frame;
  return { ...frame, mode: 'crop', crop: { ...cur, x: cur.x + dxMm, y: cur.y + dyMm } };
}

/** Set the exact printed width or height in mm, keeping aspect ratio and the image centre. */
export function setImageSizeMm(frame: Frame, frameRect: RectMm, dim: 'w' | 'h', valueMm: number): Frame {
  const cur = imageRectInFrame(frame, frameRect);
  if (!cur || !frame.image || !(valueMm > 0)) return frame;
  const aspect = frame.image.pxW / frame.image.pxH;
  const w = dim === 'w' ? valueMm : valueMm * aspect;
  const h = dim === 'h' ? valueMm : valueMm / aspect;
  const cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2;
  return { ...frame, mode: 'crop', crop: { x: cx - w / 2, y: cy - h / 2, w, h } };
}

/** Scale the image about a frame-relative point (switches to crop mode). */
export function zoomImage(frame: Frame, frameRect: RectMm, factor: number, aboutX: number, aboutY: number): Frame {
  const cur = imageRectInFrame(frame, frameRect);
  if (!cur || !(factor > 0)) return frame;
  return {
    ...frame, mode: 'crop',
    crop: { x: aboutX - (aboutX - cur.x) * factor, y: aboutY - (aboutY - cur.y) * factor, w: cur.w * factor, h: cur.h * factor },
  };
}

/** Align the image inside its frame. Works in every mode. */
export function alignImage(frame: Frame, frameRect: RectMm, h?: HAlign, v?: VAlign): Frame {
  const next: Frame = { ...frame, hAlign: h ?? frame.hAlign, vAlign: v ?? frame.vAlign };
  if (frame.mode === 'crop' && frame.crop) {
    const c = { ...frame.crop };
    if (h) c.x = (frameRect.w - c.w) * hf(h);
    if (v) c.y = (frameRect.h - c.h) * vf(v);
    next.crop = c;
  }
  return next;
}

// ---------- rasterisation helpers ----------

export const mmToPx = (mm: number, dpi: number) => (mm / MM_PER_INCH) * dpi;

export function pageSizePx(l: PrintLayout, dpi = l.dpi): { w: number; h: number } {
  const p = pageSizeMm(l);
  return { w: Math.round(mmToPx(p.w, dpi)), h: Math.round(mmToPx(p.h, dpi)) };
}

/** Integer pixel rect, each edge rounded independently, so shared mm edges map to the same pixel boundary. */
export function rectToPx(r: RectMm, dpi: number): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.round(mmToPx(r.x, dpi)), y0: Math.round(mmToPx(r.y, dpi)),
    x1: Math.round(mmToPx(r.x + r.w, dpi)), y1: Math.round(mmToPx(r.y + r.h, dpi)),
  };
}

export function fmtMm(v: number): string {
  return (Math.round(v * 100) / 100).toString();
}
