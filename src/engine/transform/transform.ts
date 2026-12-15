/**
 * Free Transform (Phase 3).
 *
 * A transform is described the way the user edits it: a source rectangle (the
 * layer's content bounds when the transform started), plus where its centre
 * goes, how much it is scaled on each axis and how far it is rotated. Everything
 * else (the affine matrix, the handles, the resampled pixels) is derived from
 * that, so dragging a handle never accumulates rounding error.
 */
import type { Rect, RasterLayer } from '../document/Document';
import type { LayerPixels } from '../document/commands';

export interface TransformState {
  /** what is being transformed, in document pixels */
  source: Rect;
  /** where the centre of the source ends up, in document pixels */
  cx: number;
  cy: number;
  /** scale factors; negative flips */
  sx: number;
  sy: number;
  /** clockwise, in degrees */
  rotation: number;
}

/** 2D affine [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f (canvas setTransform order). */
export type Affine = [number, number, number, number, number, number];
export interface Pt { x: number; y: number }

export function initialTransform(source: Rect): TransformState {
  return { source, cx: source.x + source.width / 2, cy: source.y + source.height / 2, sx: 1, sy: 1, rotation: 0 };
}

export function isIdentity(t: TransformState): boolean {
  const s = t.source;
  return t.sx === 1 && t.sy === 1 && t.rotation % 360 === 0 && t.cx === s.x + s.width / 2 && t.cy === s.y + s.height / 2;
}

/** Maps source document coordinates to transformed document coordinates. */
export function transformMatrix(t: TransformState): Affine {
  const r = (t.rotation * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const scx = t.source.x + t.source.width / 2, scy = t.source.y + t.source.height / 2;
  const a = cos * t.sx, b = sin * t.sx, c = -sin * t.sy, d = cos * t.sy;
  return [a, b, c, d, t.cx - a * scx - c * scy, t.cy - b * scx - d * scy];
}

export function apply(m: Affine, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function invert(m: Affine): Affine {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new Error('Transform is not invertible (zero width or height)');
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/**
 * Handle positions as unit offsets from the centre: corners and edge midpoints,
 * clockwise from top-left. Index 8 is the centre reference point.
 */
export const HANDLES: readonly Pt[] = [
  { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 },
  { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 },
];

/** Document-space positions of the 8 handles. */
export function handlePoints(t: TransformState): Pt[] {
  const m = transformMatrix(t), s = t.source;
  return HANDLES.map((h) => apply(m, { x: s.x + ((h.x + 1) / 2) * s.width, y: s.y + ((h.y + 1) / 2) * s.height }));
}

/** Corners (top-left, top-right, bottom-right, bottom-left) in document space. */
export function cornerPoints(t: TransformState): Pt[] {
  const h = handlePoints(t);
  return [h[0]!, h[2]!, h[4]!, h[6]!];
}

/** Is a document point inside the transformed box? */
export function containsPoint(t: TransformState, p: Pt): boolean {
  try {
    const q = apply(invert(transformMatrix(t)), p), s = t.source;
    return q.x >= s.x && q.x <= s.x + s.width && q.y >= s.y && q.y <= s.y + s.height;
  } catch { return false; }
}

export interface ScaleOptions {
  /** keep the aspect ratio (corner handles) */
  proportional: boolean;
  /** scale about the centre instead of the opposite handle */
  fromCenter: boolean;
}

/**
 * Drag handle `index` (0..7) of `start` so it sits under document point `p`.
 * Always computed from the state at the start of the drag.
 */
export function dragHandle(start: TransformState, index: number, p: Pt, opt: ScaleOptions): TransformState {
  const h = HANDLES[index]!;
  const r = (start.rotation * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const w = start.source.width, hh = start.source.height;
  // pointer in the box's own (unrotated) frame, relative to the start centre
  const dx = p.x - start.cx, dy = p.y - start.cy;
  const q = { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  // the fixed point: opposite handle, or the centre with Alt
  const anchor = opt.fromCenter ? { x: 0, y: 0 } : { x: (-h.x * start.sx * w) / 2, y: (-h.y * start.sy * hh) / 2 };
  const span = opt.fromCenter ? 0.5 : 1;

  let sx = start.sx, sy = start.sy;
  if (h.x !== 0) sx = ((q.x - anchor.x) * h.x) / (w * span);
  if (h.y !== 0) sy = ((q.y - anchor.y) * h.y) / (hh * span);
  if (opt.proportional && h.x !== 0 && h.y !== 0) {
    const rx = sx / start.sx, ry = sy / start.sy;
    const k = Math.abs(rx) > Math.abs(ry) ? rx : ry;
    sx = start.sx * k; sy = start.sy * k;
  }
  // keep a minimum size of one pixel so the matrix stays invertible
  const min = (v: number, size: number) => (Math.abs(v * size) < 1 ? Math.sign(v || 1) / size : v);
  sx = min(sx, w); sy = min(sy, hh);

  // new centre in the box frame: midway between the anchor and the dragged handle
  const local = opt.fromCenter
    ? { x: 0, y: 0 }
    : { x: h.x !== 0 ? anchor.x + (h.x * sx * w) / 2 : 0, y: h.y !== 0 ? anchor.y + (h.y * sy * hh) / 2 : 0 };
  return {
    ...start, sx, sy,
    cx: start.cx + local.x * cos - local.y * sin,
    cy: start.cy + local.x * sin + local.y * cos,
  };
}

/** Rotate about the centre by the angle swept from `from` to `to`; `snap` rounds to 15°. */
export function dragRotate(start: TransformState, from: Pt, to: Pt, snap: boolean): TransformState {
  const a0 = Math.atan2(from.y - start.cy, from.x - start.cx), a1 = Math.atan2(to.y - start.cy, to.x - start.cx);
  let rot = start.rotation + ((a1 - a0) * 180) / Math.PI;
  if (snap) rot = Math.round(rot / 15) * 15;
  rot = ((((rot + 180) % 360) + 360) % 360) - 180;
  return { ...start, rotation: rot };
}

/** Bounding box of the transformed source, in whole document pixels. */
export function transformedBounds(t: TransformState): Rect {
  const c = cornerPoints(t);
  const x0 = Math.floor(Math.min(...c.map((p) => p.x)) + 1e-6), y0 = Math.floor(Math.min(...c.map((p) => p.y)) + 1e-6);
  const x1 = Math.ceil(Math.max(...c.map((p) => p.x)) - 1e-6), y1 = Math.ceil(Math.max(...c.map((p) => p.y)) - 1e-6);
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

/** Largest side a transform may produce (the PSD limit). */
export const MAX_TRANSFORM_SIDE = 30000;

/**
 * Resample the layer through the transform (bilinear, premultiplied alpha so edges
 * don't darken). Only the source rectangle is transformed; the result is a new
 * pixel buffer with its own bounds. A whole-pixel move is copied exactly.
 */
export function renderTransform(layer: RasterLayer, t: TransformState): LayerPixels {
  const s = t.source;
  const out = transformedBounds(t);
  if (out.width > MAX_TRANSFORM_SIDE || out.height > MAX_TRANSFORM_SIDE) {
    throw new Error(`The result would be ${out.width}×${out.height} px; the limit is ${MAX_TRANSFORM_SIDE} px per side.`);
  }
  const dst = new Uint8ClampedArray(out.width * out.height * 4);
  const src = layer.pixels, lw = layer.width, lh = layer.height;
  // source rectangle in layer-local pixels, clipped to the buffer
  const sx0 = Math.max(0, s.x - layer.x), sy0 = Math.max(0, s.y - layer.y);
  const sx1 = Math.min(lw, s.x + s.width - layer.x), sy1 = Math.min(lh, s.y + s.height - layer.y);

  const dxShift = t.cx - (s.x + s.width / 2), dyShift = t.cy - (s.y + s.height / 2);
  if (t.sx === 1 && t.sy === 1 && t.rotation % 360 === 0 && Number.isInteger(dxShift) && Number.isInteger(dyShift)) {
    for (let y = sy0; y < sy1; y++) {
      const oy = y + layer.y + dyShift - out.y, ox = sx0 + layer.x + dxShift - out.x;
      if (oy < 0 || oy >= out.height) continue;
      dst.set(src.subarray((y * lw + sx0) * 4, (y * lw + sx1) * 4), (oy * out.width + ox) * 4);
    }
    return { ...out, pixels: dst };
  }

  const inv = invert(transformMatrix(t));
  // sample at pixel centres; source pixel (i, j) has its centre at (i + 0.5, j + 0.5)
  const ox = layer.x + 0.5, oy = layer.y + 0.5;
  const px = (i: number, j: number, c: number) =>
    i < sx0 || j < sy0 || i >= sx1 || j >= sy1 ? 0 : src[(j * lw + i) * 4 + c]!;
  for (let y = 0; y < out.height; y++) {
    const docY = out.y + y + 0.5;
    for (let x = 0; x < out.width; x++) {
      const docX = out.x + x + 0.5;
      const u = inv[0] * docX + inv[2] * docY + inv[4] - ox;
      const v = inv[1] * docX + inv[3] * docY + inv[5] - oy;
      if (u < sx0 - 1 || v < sy0 - 1 || u >= sx1 || v >= sy1) continue;
      const i0 = Math.floor(u), j0 = Math.floor(v), fx = u - i0, fy = v - j0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const a00 = px(i0, j0, 3), a10 = px(i0 + 1, j0, 3), a01 = px(i0, j0 + 1, 3), a11 = px(i0 + 1, j0 + 1, 3);
      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
      if (a <= 0.001) continue;
      const di = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        dst[di + c] = (px(i0, j0, c) * a00 * w00 + px(i0 + 1, j0, c) * a10 * w10 + px(i0, j0 + 1, c) * a01 * w01 + px(i0 + 1, j0 + 1, c) * a11 * w11) / a;
      }
      dst[di + 3] = a;
    }
  }
  return { ...out, pixels: dst };
}
