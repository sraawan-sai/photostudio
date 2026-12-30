/**
 * Pixel selections. A selection is a document-sized 8-bit mask (0 = not
 * selected, 255 = fully selected, in-between = feathered/anti-aliased) plus the
 * tight bounds of its non-zero pixels. Selections are immutable: every edit
 * makes a new one, so history can keep references.
 */
import type { Rect } from './Document';

export interface Selection {
  /** width*height of the document */
  mask: Uint8ClampedArray;
  width: number;
  height: number;
  /** bounds of mask > 0 */
  bounds: Rect;
}

export type SelectionMode = 'new' | 'add' | 'subtract' | 'intersect';

/** Tight bounds of the mask's non-zero pixels, or null if nothing is selected. */
export function maskBounds(mask: Uint8ClampedArray, w: number, h: number): Rect | null {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let first = -1;
    for (let x = 0; x < w; x++) if (mask[row + x]! > 0) { first = x; break; }
    if (first < 0) continue;
    let last = first;
    for (let x = w - 1; x > first; x--) if (mask[row + x]! > 0) { last = x; break; }
    if (y < minY) minY = y;
    maxY = y;
    if (first < minX) minX = first;
    if (last > maxX) maxX = last;
  }
  return maxY < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Wrap a mask as a Selection; null if it selects nothing. */
export function fromMask(mask: Uint8ClampedArray, w: number, h: number): Selection | null {
  const bounds = maskBounds(mask, w, h);
  return bounds ? { mask, width: w, height: h, bounds } : null;
}

/** Integer rectangle clipped to the canvas, or null if it misses. */
export function clipRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(w, Math.ceil(r.x + r.width)), y1 = Math.min(h, Math.ceil(r.y + r.height));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

export function rectMask(w: number, h: number, r: Rect): Uint8ClampedArray {
  const m = new Uint8ClampedArray(w * h);
  // round to whole pixels, as Photoshop's marquee does
  const c = clipRect({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.x + r.width) - Math.round(r.x), height: Math.round(r.y + r.height) - Math.round(r.y) }, w, h);
  if (!c) return m;
  for (let y = c.y; y < c.y + c.height; y++) m.fill(255, y * w + c.x, y * w + c.x + c.width);
  return m;
}

/** Ellipse inscribed in r; edge pixels get partial coverage when antiAlias is on (4×4 samples). */
export function ellipseMask(w: number, h: number, r: Rect, antiAlias = true): Uint8ClampedArray {
  const m = new Uint8ClampedArray(w * h);
  const rx = r.width / 2, ry = r.height / 2;
  if (rx <= 0 || ry <= 0) return m;
  const cx = r.x + rx, cy = r.y + ry;
  const c = clipRect(r, w, h);
  if (!c) return m;
  const edge = 1.5 / Math.min(rx, ry);
  for (let y = c.y; y < c.y + c.height; y++) {
    for (let x = c.x; x < c.x + c.width; x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      let v: number;
      if (!antiAlias || Math.abs(d - 1) > edge) v = d <= 1 ? 255 : 0;
      else {
        let n = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
          const ex = (x + (sx + 0.5) / 4 - cx) / rx, ey = (y + (sy + 0.5) / 4 - cy) / ry;
          if (ex * ex + ey * ey <= 1) n++;
        }
        v = Math.round((n / 16) * 255);
      }
      m[y * w + x] = v;
    }
  }
  return m;
}

/**
 * Closed polygon (Lasso, Polygonal Lasso), non-zero winding. Coverage is exact across each
 * row and sampled on 4 sub-rows (anti-aliased), or taken at the pixel centre without anti-alias.
 * Runs in O(rows × edges), so long freehand lassos on A4 300 ppi documents stay fast.
 */
export function polygonMask(w: number, h: number, pts: readonly { x: number; y: number }[], antiAlias = true): Uint8ClampedArray {
  const m = new Uint8ClampedArray(w * h);
  const n = pts.length;
  if (n < 3) return m;
  // edges as (x0, y0, x1, y1, dir) with y0 < y1; horizontal edges never cross a scanline
  const ex0: number[] = [], ey0: number[] = [], ex1: number[] = [], ey1: number[] = [], dir: number[] = [];
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!, b = pts[(i + 1) % n]!;
    if (a.y === b.y) continue;
    const up = a.y < b.y;
    ex0.push(up ? a.x : b.x); ey0.push(up ? a.y : b.y); ex1.push(up ? b.x : a.x); ey1.push(up ? b.y : a.y); dir.push(up ? 1 : -1);
    minY = Math.min(minY, a.y, b.y); maxY = Math.max(maxY, a.y, b.y);
  }
  if (!ex0.length) return m;
  // edges sorted by top so each scanline only visits the edges that can cross it
  const order = ex0.map((_, i) => i).sort((p, q) => ey0[p]! - ey0[q]!);
  const sub = antiAlias ? 4 : 1;
  const row = new Float32Array(w + 1);
  const xs: number[] = [], ws: number[] = [];
  let active: number[] = [], next = 0;
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(h, Math.ceil(maxY));
  for (let y = y0; y < y1; y++) {
    row.fill(0);
    let any = false;
    for (let s = 0; s < sub; s++) {
      const sy = y + (antiAlias ? (s + 0.5) / sub : 0.5);
      while (next < order.length && ey0[order[next]!]! <= sy) active.push(order[next++]!);
      active = active.filter((e) => ey1[e]! > sy);
      xs.length = 0; ws.length = 0;
      for (const e of active) {
        if (ey0[e]! > sy) continue;
        const t = (sy - ey0[e]!) / (ey1[e]! - ey0[e]!);
        xs.push(ex0[e]! + t * (ex1[e]! - ex0[e]!)); ws.push(dir[e]!);
      }
      if (xs.length < 2) continue;
      const idx = xs.map((_, i) => i).sort((p, q) => xs[p]! - xs[q]!);
      let wind = 0;
      for (let k = 0; k < idx.length - 1; k++) {
        wind += ws[idx[k]!]!;
        if (wind === 0) continue;
        const a = Math.max(0, xs[idx[k]!]!), b = Math.min(w, xs[idx[k + 1]!]!);
        if (b <= a) continue;
        any = true;
        if (!antiAlias) {
          // pixel centres inside [a, b)
          for (let x = Math.max(0, Math.ceil(a - 0.5)); x < w && x + 0.5 < b; x++) row[x] = 1;
          continue;
        }
        const ia = Math.floor(a), ib = Math.floor(b);
        if (ia === ib) { row[ia]! += (b - a) / sub; continue; }
        row[ia]! += (ia + 1 - a) / sub;
        for (let x = ia + 1; x < ib; x++) row[x]! += 1 / sub;
        if (ib < w) row[ib]! += (b - ib) / sub;
      }
    }
    if (!any) continue;
    const o = y * w;
    for (let x = 0; x < w; x++) if (row[x]! > 0) m[o + x] = Math.round(Math.min(1, row[x]!) * 255);
  }
  return m;
}

/** Combine a new shape with the current selection (Shift = add, Alt = subtract, Shift+Alt = intersect). */
export function combine(current: Selection | null, shape: Uint8ClampedArray, w: number, h: number, mode: SelectionMode): Selection | null {
  if (mode === 'new') return fromMask(shape, w, h);
  if (!current) return mode === 'add' ? fromMask(shape, w, h) : null; // nothing to subtract from or intersect with
  const a = current.mask, out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) {
    const p = a[i]!, q = shape[i]!;
    out[i] = mode === 'add' ? Math.max(p, q) : mode === 'subtract' ? (p * (255 - q)) / 255 : (p * q) / 255;
  }
  return fromMask(out, w, h);
}

export function selectAll(w: number, h: number): Selection {
  return { mask: new Uint8ClampedArray(w * h).fill(255), width: w, height: h, bounds: { x: 0, y: 0, width: w, height: h } };
}

export function invert(sel: Selection | null, w: number, h: number): Selection | null {
  if (!sel) return selectAll(w, h);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = 255 - sel.mask[i]!;
  return fromMask(out, w, h);
}

/** Shift the selection outline (not the pixels) by whole pixels; parts pushed off the canvas are dropped. */
export function translate(sel: Selection, dx: number, dy: number): Selection | null {
  const { width: w, height: h } = sel, out = new Uint8ClampedArray(w * h);
  dx = Math.round(dx); dy = Math.round(dy);
  const b = sel.bounds;
  for (let y = b.y; y < b.y + b.height; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= h) continue;
    for (let x = b.x; x < b.x + b.width; x++) {
      const tx = x + dx;
      if (tx >= 0 && tx < w) out[ty * w + tx] = sel.mask[y * w + x]!;
    }
  }
  return fromMask(out, w, h);
}

/** True when the pixel under a document point is at least half selected. */
export function isSelectedAt(sel: Selection | null, x: number, y: number): boolean {
  if (!sel) return false;
  const xi = Math.floor(x), yi = Math.floor(y);
  return xi >= 0 && yi >= 0 && xi < sel.width && yi < sel.height && sel.mask[yi * sel.width + xi]! >= 128;
}

/**
 * Chamfer distance (in px, 1 / √2 steps) from every pixel to the nearest pixel where `inside(i)` holds.
 * Two passes, linear time; good enough for Expand/Contract up to hundreds of pixels.
 */
function distanceTo(w: number, h: number, inside: (i: number) => boolean): Float32Array {
  const INF = 1e9, D = Math.SQRT2;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside(i) ? 0 : INF;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let v = d[i]!;
    if (v === 0) continue;
    if (x > 0) v = Math.min(v, d[i - 1]! + 1);
    if (y > 0) {
      v = Math.min(v, d[i - w]! + 1);
      if (x > 0) v = Math.min(v, d[i - w - 1]! + D);
      if (x < w - 1) v = Math.min(v, d[i - w + 1]! + D);
    }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    let v = d[i]!;
    if (v === 0) continue;
    if (x < w - 1) v = Math.min(v, d[i + 1]! + 1);
    if (y < h - 1) {
      v = Math.min(v, d[i + w]! + 1);
      if (x < w - 1) v = Math.min(v, d[i + w + 1]! + D);
      if (x > 0) v = Math.min(v, d[i + w - 1]! + D);
    }
    d[i] = v;
  }
  return d;
}

/** Select › Modify › Expand: grow by n px. */
export function expand(sel: Selection, n: number): Selection | null {
  const { width: w, height: h, mask } = sel;
  const d = distanceTo(w, h, (i) => mask[i]! >= 128);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i]! <= n ? 255 : 0;
  return fromMask(out, w, h);
}

/** Select › Modify › Contract: shrink by n px. The canvas edge does not count as unselected (as in Photoshop). */
export function contract(sel: Selection, n: number): Selection | null {
  const { width: w, height: h, mask } = sel;
  const d = distanceTo(w, h, (i) => mask[i]! < 128);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i]! > n ? mask[i]! : 0;
  return fromMask(out, w, h);
}

/** Select › Modify › Border: a band of the given width centred on the selection edge. */
export function border(sel: Selection, width: number): Selection | null {
  const half = Math.max(1, width / 2);
  const outer = expand(sel, half), inner = contract(sel, half);
  if (!outer) return null;
  if (!inner) return outer;
  return combine(outer, inner.mask, sel.width, sel.height, 'subtract');
}

/** Three box blurs approximate a Gaussian of the given radius (Select › Modify › Feather, marquee Feather). */
export function feather(sel: Selection, radius: number): Selection | null {
  if (radius <= 0) return sel;
  const { width: w, height: h } = sel;
  const sigma = radius / 2;
  // box sizes for 3 passes (Kovesi)
  const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(ideal); if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  const sizes = [0, 1, 2].map((i) => (i < m ? wl : wl + 2));
  let a = Float32Array.from(sel.mask), b = new Float32Array(w * h);
  for (const s of sizes) {
    const r = (s - 1) / 2;
    boxH(a, b, w, h, r); boxV(b, a, w, h, r);
  }
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(a[i]!);
  return fromMask(out, w, h);
}

function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r - 1; x < r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))]!;
    for (let x = 0; x < w; x++) {
      acc += src[row + Math.min(w - 1, x + r)]! - src[row + Math.max(0, x - r - 1)]!;
      dst[row + x] = acc / n;
    }
  }
}

function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r - 1; y < r; y++) acc += src[Math.min(h - 1, Math.max(0, y)) * w + x]!;
    for (let y = 0; y < h; y++) {
      acc += src[Math.min(h - 1, y + r) * w + x]! - src[Math.max(0, y - r - 1) * w + x]!;
      dst[y * w + x] = acc / n;
    }
  }
}

/**
 * Outline of the selection (mask ≥ 50%) as line segments [x1, y1, x2, y2, …] in document
 * pixels, with runs merged, for drawing marching ants.
 */
export function outline(sel: Selection): Float32Array {
  const { width: w, height: h, mask } = sel, b = sel.bounds;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]! >= 128;
  const segs: number[] = [];
  for (let y = b.y; y <= b.y + b.height; y++) {
    let start = -1;
    for (let x = b.x; x <= b.x + b.width; x++) {
      const edge = x < b.x + b.width && on(x, y - 1) !== on(x, y);
      if (edge && start < 0) start = x;
      if (!edge && start >= 0) { segs.push(start, y, x, y); start = -1; }
    }
  }
  for (let x = b.x; x <= b.x + b.width; x++) {
    let start = -1;
    for (let y = b.y; y <= b.y + b.height; y++) {
      const edge = y < b.y + b.height && on(x - 1, y) !== on(x, y);
      if (edge && start < 0) start = y;
      if (!edge && start >= 0) { segs.push(x, start, x, y); start = -1; }
    }
  }
  return Float32Array.from(segs);
}
