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

/** Images per page. 2 splits the page in halves; the others are an even grid. */
export const FRAME_COUNTS = [2, 4, 6, 8, 9] as const;
export type FrameCount = (typeof FRAME_COUNTS)[number];

export interface PrintLayout {
  paper: PaperName;
  orientation: Orientation;
  /** how 2 images are split (only used when count is 2) */
  split: SplitDirection;
  /** share of the content area taken by the first frame (0.5 = exact 50/50; only used when count is 2) */
  ratio: number;
  /** images per page */
  count: FrameCount;
  /** gap between neighbouring frames in mm (default 0 = touching) */
  gap: number;
  margins: Margins;
  dpi: number;
  /** one per cell, row by row from the top-left; length === count */
  frames: Frame[];
}

export function defaultFrame(id: string): Frame {
  return { id, image: null, mode: 'fill', hAlign: 'center', vAlign: 'middle', crop: null };
}

export function createA4Layout(orientation: Orientation = 'portrait', split: SplitDirection = 'horizontal', count: FrameCount = 2): PrintLayout {
  return withFrameCount({
    paper: 'A4', orientation, split, ratio: 0.5, count, gap: 0,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    dpi: 300,
    frames: [],
  });
}

const isCount = (n: unknown): n is FrameCount => (FRAME_COUNTS as readonly unknown[]).includes(n);

/** Columns × rows for the layout. Portrait pages get more rows than columns, landscape the reverse. */
export function gridOf(l: Pick<PrintLayout, 'count' | 'split' | 'orientation'>): { cols: number; rows: number } {
  const n = isCount(l.count) ? l.count : 2;
  if (n === 2) return l.split === 'horizontal' ? { cols: 1, rows: 2 } : { cols: 2, rows: 1 };
  const [a, b] = n === 4 ? [2, 2] : n === 6 ? [2, 3] : n === 8 ? [2, 4] : [3, 3];
  return l.orientation === 'portrait' ? { cols: a, rows: b } : { cols: b, rows: a };
}

/** The layout with exactly `count` frames: images in the first cells are kept, new cells are empty. */
export function withFrameCount<T extends PrintLayout>(l: T): T {
  const count = isCount(l.count) ? l.count : 2;
  const frames = Array.from({ length: count }, (_, i) => l.frames?.[i] ?? defaultFrame(`frame-${i + 1}`));
  return { ...l, count, frames };
}

/** Where frame `i` sits: its row and column (0-based). */
export function cellOf(l: PrintLayout, i: number): { row: number; col: number } {
  const { cols } = gridOf(l);
  return { row: Math.floor(i / cols), col: i % cols };
}

/** Human name for frame `i`: Top/Bottom or Left/Right for two images, "Row 2, Col 1" otherwise. */
export function frameName(l: PrintLayout, i: number): string {
  if (l.count === 2) return l.split === 'horizontal' ? (i === 0 ? 'Top' : 'Bottom') : (i === 0 ? 'Left' : 'Right');
  const { row, col } = cellOf(l, i);
  return `Row ${row + 1}, Col ${col + 1}`;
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
  const g = gridOf(l);
  if (c.w - l.gap * (g.cols - 1) <= 0 || c.h - l.gap * (g.rows - 1) <= 0) errs.push('Gap is larger than the printable area.');
  if (l.count === 2 && !(l.ratio > 0 && l.ratio < 1)) errs.push('Split ratio must be between 0 and 1.');
  if (!(l.dpi >= 72 && l.dpi <= 1200)) errs.push('Resolution must be between 72 and 1200 DPI.');
  return errs;
}

/** Start/end of each cell along one axis (mm). Two cells use `ratio`; more are equal. */
function axisEdges(start: number, len: number, n: number, gap: number, ratio: number): [number, number][] {
  const usable = len - gap * (n - 1);
  const out: [number, number][] = [];
  let pos = start;
  for (let k = 0; k < n; k++) {
    // the last cell ends exactly at the content edge, so rounding never leaves a sliver
    const size = n === 2 ? (k === 0 ? usable * ratio : usable * (1 - ratio)) : usable / n;
    const end = k === n - 1 ? start + len : pos + size;
    out.push([pos, end]);
    pos = end + gap;
  }
  return out;
}

function cellEdges(l: PrintLayout) {
  const c = contentRect(l), g = gridOf(l);
  const ratio = l.count === 2 ? l.ratio : 0.5;
  return {
    c, g,
    xs: axisEdges(c.x, c.w, g.cols, l.gap, g.cols === 2 && g.rows === 1 ? ratio : 0.5),
    ys: axisEdges(c.y, c.h, g.rows, l.gap, g.rows === 2 && g.cols === 1 ? ratio : 0.5),
  };
}

/** Frame rectangles in page mm, row by row. With gap 0, neighbours share their edge exactly. */
export function frameRects(l: PrintLayout): RectMm[] {
  const { g, xs, ys } = cellEdges(l);
  const out: RectMm[] = [];
  for (let r = 0; r < g.rows; r++) for (let k = 0; k < g.cols; k++) {
    out.push({ x: xs[k]![0], y: ys[r]![0], w: xs[k]![1] - xs[k]![0], h: ys[r]![1] - ys[r]![0] });
  }
  return out;
}

/**
 * Integer device-pixel boxes for every frame, rounded per edge from the *same* mm edge
 * values, so a shared edge lands on the same pixel boundary (no gap, no overlap).
 */
export function framePxBoxes(l: PrintLayout, dpi = l.dpi): PxBox[] {
  const { g, xs, ys } = cellEdges(l);
  const px = (mm: number) => Math.round(mmToPx(mm, dpi));
  const out: PxBox[] = [];
  for (let r = 0; r < g.rows; r++) for (let k = 0; k < g.cols; k++) {
    out.push({ x0: px(xs[k]![0]), x1: px(xs[k]![1]), y0: px(ys[r]![0]), y1: px(ys[r]![1]) });
  }
  return out;
}

export interface PxBox { x0: number; y0: number; x1: number; y1: number }

/**
 * Guides (in device pixels) for exporting a layout to a layered format: every cell
 * edge that is not the page edge (content edges with margins, and both sides of each
 * gap; one line per shared edge when the gap is 0). Same rounding as the pixel boxes.
 */
export function layoutGuidesPx(l: PrintLayout, dpi = l.dpi): { orientation: 'h' | 'v'; position: number }[] {
  const pg = pageSizePx(l, dpi);
  const h = new Set<number>(), v = new Set<number>();
  for (const b of framePxBoxes(l, dpi)) {
    for (const y of [b.y0, b.y1]) if (y > 0 && y < pg.h) h.add(y);
    for (const x of [b.x0, b.x1]) if (x > 0 && x < pg.w) v.add(x);
  }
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
