/**
 * Painting engine: brush dabs, strokes, flood fill and gradients.
 *
 * A stroke works on a copy of the layer's pixels. Dabs accumulate into a
 * coverage mask (flow builds up within the stroke; opacity caps it), and the
 * pixels under each dab are recomputed from the original copy, so a stroke
 * never darkens where it overlaps itself beyond its opacity, as in Photoshop.
 * The finished stroke is one history step.
 */
import { compositeNormal, nextRevision, type PSDocument, type Layer, type Rect } from '../document/Document';
import { setLayerPixels } from '../document/commands';
import { isBackground, type RGBA } from '../document/imageOps';

export interface BrushTip {
  /** diameter in px */
  size: number;
  /** 0..1: 1 = hard edge */
  hardness: number;
  /** 0..1: 1 = round */
  roundness: number;
  /** degrees */
  angle: number;
  /** Pencil: no anti-aliasing */
  aliased: boolean;
}

export type StrokeKind = 'paint' | 'erase' | 'clone';

export interface StrokeOptions {
  kind: StrokeKind;
  color: RGBA;
  /** 0..1 cap for the whole stroke */
  opacity: number;
  /** 0..1 per dab */
  flow: number;
  /** Eraser on the Background layer paints this colour */
  background: RGBA;
  /** Clone Stamp: source pixels in document coordinates (a doc-sized RGBA buffer) and the offset source − destination */
  clone?: { pixels: Uint8ClampedArray; width: number; height: number; dx: number; dy: number };
}

/** Coverage of a dab at distance `dist` (px) from its centre. */
function dabAlpha(dist: number, r: number, hardness: number, aliased: boolean): number {
  if (aliased) return dist <= Math.max(0.5, r) ? 1 : 0;
  if (r < 0.5) return dist <= 0.5 ? r * 2 : 0;
  if (hardness >= 0.98) return Math.min(1, Math.max(0, r + 0.5 - dist));
  const inner = r * hardness;
  if (dist <= inner) return 1;
  if (dist >= r) return 0;
  const t = (dist - inner) / (r - inner);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/** Union of two rectangles (either may be null). */
function unionRect(a: Rect | null, b: Rect): Rect {
  if (!a) return { ...b };
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  return { x: x0, y: y0, width: Math.max(a.x + a.width, b.x + b.width) - x0, height: Math.max(a.y + a.height, b.y + b.height) - y0 };
}

/**
 * One brush stroke on one layer. Create it on pointer-down, feed it points, read `dirty`
 * to redraw, and call `commit()` on pointer-up (or `cancel()`).
 */
export class PaintStroke {
  readonly layer: Layer;
  private readonly doc: PSDocument;
  private readonly opt: StrokeOptions;
  private readonly before: { x: number; y: number; width: number; height: number; pixels: Uint8ClampedArray };
  private readonly orig: Uint8ClampedArray;
  private readonly work: Uint8ClampedArray;
  private readonly mask: Float32Array;
  private readonly bg: boolean;
  private readonly sel: { mask: Uint8ClampedArray; width: number } | null;
  /** pixels changed since the last takeDirty(), in layer-local coordinates */
  private dirty: Rect | null = null;
  private last: { x: number; y: number; p: number } | null = null;
  /** distance along the path still to go before the next dab */
  private toNext = 0;
  painted = false;

  constructor(doc: PSDocument, layer: Layer, opt: StrokeOptions) {
    this.doc = doc; this.layer = layer; this.opt = opt;
    this.bg = isBackground(doc, layer);
    this.before = { x: layer.x, y: layer.y, width: layer.width, height: layer.height, pixels: layer.pixels };
    // painting can reach anywhere on the canvas: grow the layer to cover it (erasing never needs to)
    let r: Rect = { x: layer.x, y: layer.y, width: layer.width, height: layer.height };
    if (opt.kind !== 'erase') r = unionRect(r, { x: 0, y: 0, width: doc.width, height: doc.height });
    let px = layer.pixels;
    if (r.width !== layer.width || r.height !== layer.height || r.x !== layer.x || r.y !== layer.y) {
      px = new Uint8ClampedArray(r.width * r.height * 4);
      for (let y = 0; y < layer.height; y++) {
        const s = y * layer.width * 4;
        px.set(layer.pixels.subarray(s, s + layer.width * 4), ((y + layer.y - r.y) * r.width + (layer.x - r.x)) * 4);
      }
    }
    this.orig = px.slice(); // untouched copy the dabs are composited onto
    this.work = px === layer.pixels ? px.slice() : px; // never edit the buffer history holds
    this.mask = new Float32Array(r.width * r.height);
    this.sel = doc.selection ? { mask: doc.selection.mask, width: doc.selection.width } : null;
    // the layer shows the working buffer while the stroke is in progress
    layer.x = r.x; layer.y = r.y; layer.width = r.width; layer.height = r.height; layer.pixels = this.work;
    layer.revision = nextRevision();
  }

  /** Changed area since the last call (layer-local), for a partial redraw. */
  takeDirty(): Rect | null { const d = this.dirty; this.dirty = null; return d; }

  /** Stamp one dab centred at a document point. */
  dab(cx: number, cy: number, tip: BrushTip, flow = this.opt.flow): void {
    const L = this.layer, r = tip.size / 2;
    const ext = Math.ceil(r + 1);
    const x0 = Math.max(0, Math.floor(cx - ext) - L.x), x1 = Math.min(L.width, Math.ceil(cx + ext) - L.x);
    const y0 = Math.max(0, Math.floor(cy - ext) - L.y), y1 = Math.min(L.height, Math.ceil(cy + ext) - L.y);
    if (x1 <= x0 || y1 <= y0) return;
    const rad = (-tip.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const round = Math.max(0.01, tip.roundness);
    for (let y = y0; y < y1; y++) {
      const dy = y + L.y + 0.5 - cy;
      for (let x = x0; x < x1; x++) {
        const dx = x + L.x + 0.5 - cx;
        // elliptical tip: rotate into the tip's frame and stretch the short axis
        const u = dx * cos - dy * sin, v = (dx * sin + dy * cos) / round;
        const a = dabAlpha(Math.sqrt(u * u + v * v), r, tip.hardness, tip.aliased) * flow;
        if (a <= 0) continue;
        const i = y * L.width + x, m = this.mask[i]!;
        this.mask[i] = m + (1 - m) * a;
      }
    }
    this.apply({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }

  /** Recompute pixels of a layer-local rectangle from the original copy and the mask. */
  private apply(r: Rect): void {
    const L = this.layer, { opacity, color, kind, background, clone } = this.opt;
    const tmp = new Uint8ClampedArray(4);
    for (let y = r.y; y < r.y + r.height; y++) {
      const dy = y + L.y;
      for (let x = r.x; x < r.x + r.width; x++) {
        const i = y * L.width + x, m = this.mask[i]!;
        if (m <= 0) continue;
        const dx = x + L.x;
        let k = m * opacity;
        if (this.sel) {
          if (dx < 0 || dy < 0 || dx >= this.sel.width || dy >= this.doc.height) continue;
          k *= this.sel.mask[dy * this.sel.width + dx]! / 255;
          if (k <= 0) continue;
        }
        const p = i * 4, o = this.orig, w = this.work;
        w[p] = o[p]!; w[p + 1] = o[p + 1]!; w[p + 2] = o[p + 2]!; w[p + 3] = o[p + 3]!;
        if (kind === 'erase') {
          if (this.bg) { tmp[0] = background.r; tmp[1] = background.g; tmp[2] = background.b; tmp[3] = 255; compositeNormal(w.subarray(p, p + 4), tmp, k); }
          else w[p + 3] = o[p + 3]! * (1 - k);
          continue;
        }
        if (kind === 'clone' && clone) {
          const sx = dx + clone.dx, sy = dy + clone.dy;
          if (sx < 0 || sy < 0 || sx >= clone.width || sy >= clone.height) continue;
          const s = (sy * clone.width + sx) * 4;
          tmp[0] = clone.pixels[s]!; tmp[1] = clone.pixels[s + 1]!; tmp[2] = clone.pixels[s + 2]!; tmp[3] = clone.pixels[s + 3]!;
        } else { tmp[0] = color.r; tmp[1] = color.g; tmp[2] = color.b; tmp[3] = color.a; }
        compositeNormal(w.subarray(p, p + 4), tmp, k);
        if (this.bg) w[p + 3] = 255; // the Background layer stays opaque
      }
    }
    this.painted = true;
    this.dirty = unionRect(this.dirty, r);
  }

  /**
   * Add a point to the stroke: dabs are spaced along the path (spacing = fraction of the
   * size). `pressure` 0..1 scales the size when sizeByPressure is on.
   */
  lineTo(x: number, y: number, tip: BrushTip, spacing: number, pressure = 1, sizeByPressure = false): void {
    const size = (p: number) => Math.max(0.5, sizeByPressure ? tip.size * Math.max(0.05, p) : tip.size);
    const step = (p: number) => Math.max(tip.aliased ? 0.5 : 0.25, size(p) * spacing);
    if (!this.last) {
      this.dab(x, y, { ...tip, size: size(pressure) });
      this.last = { x, y, p: pressure };
      this.toNext = step(pressure);
      return;
    }
    const a = this.last, dist = Math.hypot(x - a.x, y - a.y);
    if (dist <= 0) return;
    let at = this.toNext;
    while (at <= dist) {
      const f = at / dist, p = a.p + (pressure - a.p) * f;
      this.dab(a.x + (x - a.x) * f, a.y + (y - a.y) * f, { ...tip, size: size(p) });
      at += step(p);
    }
    this.toNext = at - dist;
    this.last = { x, y, p: pressure };
  }
  /** The last point fed to the stroke (for Shift-click straight lines). */
  get end(): { x: number; y: number } | null { return this.last ? { x: this.last.x, y: this.last.y } : null; }

  /** Put the stroke into history (one step). Returns false if nothing was painted. */
  commit(label: string): boolean {
    const L = this.layer, next = { x: L.x, y: L.y, width: L.width, height: L.height, pixels: this.work };
    this.restore();
    if (!this.painted) return false;
    setLayerPixels(this.doc, L.id, next, label);
    return true;
  }

  cancel(): void { this.restore(); this.doc.invalidate(this.layer.id); }

  private restore(): void {
    const L = this.layer, b = this.before;
    L.x = b.x; L.y = b.y; L.width = b.width; L.height = b.height; L.pixels = b.pixels;
    L.revision = nextRevision();
  }
}

/** Input smoothing ("Smoothing" %): the painted point follows the pointer on a lazy string. */
export class Smoother {
  private p: { x: number; y: number } | null = null;
  constructor(private amount: number) {}
  push(x: number, y: number): { x: number; y: number } {
    if (!this.p || this.amount <= 0) { this.p = { x, y }; return this.p; }
    const k = 1 - Math.min(0.95, this.amount / 100) * 0.9;
    this.p = { x: this.p.x + (x - this.p.x) * k, y: this.p.y + (y - this.p.y) * k };
    return this.p;
  }
}

// ---------------------------------------------------------------- flood fill (Paint Bucket, Magic Wand)

/**
 * Pixels similar to the one at (sx, sy): every channel within `tolerance`. Contiguous = only
 * those connected to the start (4-way), else all similar pixels. Returns a doc-sized mask.
 */
export function similarMask(src: Uint8ClampedArray, w: number, h: number, sx: number, sy: number, tolerance: number, contiguous: boolean, antiAlias: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  sx = Math.floor(sx); sy = Math.floor(sy);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;
  const s = (sy * w + sx) * 4;
  const r0 = src[s]!, g0 = src[s + 1]!, b0 = src[s + 2]!, a0 = src[s + 3]!;
  const tol = Math.max(0, tolerance);
  const near = (i: number) => {
    const p = i * 4;
    // fully transparent pixels match each other whatever their (meaningless) colour
    if (a0 === 0 && src[p + 3]! === 0) return true;
    return Math.abs(src[p]! - r0) <= tol && Math.abs(src[p + 1]! - g0) <= tol && Math.abs(src[p + 2]! - b0) <= tol && Math.abs(src[p + 3]! - a0) <= tol;
  };
  if (!contiguous) {
    for (let i = 0; i < w * h; i++) if (near(i)) out[i] = 255;
  } else {
    // scanline fill
    const stack: number[] = [sx, sy];
    while (stack.length) {
      const y = stack.pop()!, x0 = stack.pop()!;
      let x = x0;
      const row = y * w;
      if (out[row + x] || !near(row + x)) continue;
      while (x > 0 && !out[row + x - 1] && near(row + x - 1)) x--;
      let upOpen = false, downOpen = false;
      for (; x < w && !out[row + x] && near(row + x); x++) {
        out[row + x] = 255;
        if (y > 0) {
          const n = row - w + x, ok = !out[n] && near(n);
          if (ok && !upOpen) { stack.push(x, y - 1); upOpen = true; } else if (!ok) upOpen = false;
        }
        if (y < h - 1) {
          const n = row + w + x, ok = !out[n] && near(n);
          if (ok && !downOpen) { stack.push(x, y + 1); downOpen = true; } else if (!ok) downOpen = false;
        }
      }
    }
  }
  if (antiAlias) softenEdges(out, w, h);
  return out;
}

/** Anti-alias a hard mask: edge pixels outside the mask get partial coverage from their 3×3 neighbourhood. */
function softenEdges(m: Uint8ClampedArray, w: number, h: number): void {
  const src = m.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (src[i]) continue;
    let n = 0, c = 0;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const yy = y + j, xx = x + k;
      if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue;
      c++; if (src[yy * w + xx]) n++;
    }
    if (n) m[i] = Math.round((n / c) * 160);
  }
}

/** A layer's pixels as a document-sized buffer (transparent outside the layer). */
export function layerOnCanvas(doc: PSDocument, l: Layer): Uint8ClampedArray {
  const W = doc.width, H = doc.height, out = new Uint8ClampedArray(W * H * 4);
  const x0 = Math.max(0, l.x), x1 = Math.min(W, l.x + l.width), y0 = Math.max(0, l.y), y1 = Math.min(H, l.y + l.height);
  for (let y = y0; y < y1; y++) {
    const s = ((y - l.y) * l.width + (x0 - l.x)) * 4;
    out.set(l.pixels.subarray(s, s + (x1 - x0) * 4), (y * W + x0) * 4);
  }
  return out;
}

/**
 * Paint a coverage mask (doc-sized, 0..255) onto a layer with a colour or a per-pixel colour
 * function, clipped to the selection; the layer grows to the painted area. One history step.
 */
export function paintMask(
  doc: PSDocument, l: Layer, mask: Uint8ClampedArray, color: RGBA | ((x: number, y: number, out: Uint8ClampedArray) => void),
  opacity: number, label: string, opts: { preserveTransparency?: boolean; erase?: boolean } = {},
): boolean {
  const W = doc.width, H = doc.height, sel = doc.selection;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!mask[i] || (sel && !sel.mask[i])) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return false;
  const area = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const r = opts.preserveTransparency || opts.erase ? { x: l.x, y: l.y, width: l.width, height: l.height } : unionRect({ x: l.x, y: l.y, width: l.width, height: l.height }, area);
  const px = new Uint8ClampedArray(r.width * r.height * 4);
  for (let y = 0; y < l.height; y++) {
    const s = y * l.width * 4;
    px.set(l.pixels.subarray(s, s + l.width * 4), ((y + l.y - r.y) * r.width + (l.x - r.x)) * 4);
  }
  const bg = isBackground(doc, l), tmp = new Uint8ClampedArray(4);
  const x0 = Math.max(area.x, r.x), y0 = Math.max(area.y, r.y);
  const x1 = Math.min(area.x + area.width, r.x + r.width), y1 = Math.min(area.y + area.height, r.y + r.height);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const mi = y * W + x;
    let k = (mask[mi]! / 255) * opacity;
    if (sel) k *= sel.mask[mi]! / 255;
    if (k <= 0) continue;
    const p = ((y - r.y) * r.width + (x - r.x)) * 4;
    if (opts.erase) { px[p + 3] = px[p + 3]! * (1 - k); continue; }
    if (typeof color === 'function') color(x, y, tmp); else { tmp[0] = color.r; tmp[1] = color.g; tmp[2] = color.b; tmp[3] = color.a; }
    if (opts.preserveTransparency) {
      if (px[p + 3]! === 0) continue;
      const f = k * (tmp[3]! / 255);
      for (let c = 0; c < 3; c++) px[p + c] = px[p + c]! + (tmp[c]! - px[p + c]!) * f;
    } else compositeNormal(px.subarray(p, p + 4), tmp, k);
    if (bg) px[p + 3] = 255;
  }
  setLayerPixels(doc, l.id, { ...r, pixels: px }, label);
  return true;
}

// ---------------------------------------------------------------- gradients

export type GradientType = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
export interface GradientStop { pos: number; color: RGBA }

/** Position 0..1 along the gradient for a pixel centre. */
export function gradientT(type: GradientType, x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1e-9, len = Math.sqrt(len2);
  const px = x - a.x, py = y - a.y;
  switch (type) {
    case 'linear': return (px * dx + py * dy) / len2;
    case 'reflected': return Math.abs((px * dx + py * dy) / len2);
    case 'radial': return Math.sqrt(px * px + py * py) / len;
    case 'diamond': { // rotated square
      const u = (px * dx + py * dy) / len, v = (-px * dy + py * dx) / len;
      return (Math.abs(u) + Math.abs(v)) / len;
    }
    default: { // angle: sweeps clockwise from the drag direction
      let t = (Math.atan2(py, px) - Math.atan2(dy, dx)) / (Math.PI * 2);
      t -= Math.floor(t);
      return t;
    }
  }
}

/** Colour at position t through the stops (sorted by pos), interpolated in straight RGBA (unrounded). */
export function sampleStops(stops: GradientStop[], t: number, out: Float32Array | Uint8ClampedArray): void {
  t = Math.min(1, Math.max(0, t));
  let i = 0;
  while (i < stops.length - 1 && stops[i + 1]!.pos < t) i++;
  const a = stops[i]!, b = stops[Math.min(i + 1, stops.length - 1)]!;
  const f = b.pos > a.pos ? Math.min(1, Math.max(0, (t - a.pos) / (b.pos - a.pos))) : 0;
  out[0] = a.color.r + (b.color.r - a.color.r) * f; out[1] = a.color.g + (b.color.g - a.color.g) * f;
  out[2] = a.color.b + (b.color.b - a.color.b) * f; out[3] = a.color.a + (b.color.a - a.color.a) * f;
}

/** Gradient tool: fill the selection (or the whole layer area on the canvas) with a gradient. */
export function drawGradient(doc: PSDocument, l: Layer, type: GradientType, a: { x: number; y: number }, b: { x: number; y: number }, stops: GradientStop[], opacity: number, reverse: boolean): boolean {
  const W = doc.width, H = doc.height;
  const all = new Uint8ClampedArray(W * H).fill(255);
  const s = reverse ? stops.map((st) => ({ pos: 1 - st.pos, color: st.color })).reverse() : stops;
  // ordered dither (±0.5 level) avoids banding in long gradients
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const f = new Float32Array(4);
  return paintMask(doc, l, all, (x, y, out) => {
    sampleStops(s, gradientT(type, x + 0.5, y + 0.5, a, b), f);
    const d = BAYER[(y & 3) * 4 + (x & 3)]! / 16 - 0.47;
    out[0] = f[0]! + d; out[1] = f[1]! + d; out[2] = f[2]! + d; out[3] = f[3]!;
  }, opacity, 'Gradient');
}
