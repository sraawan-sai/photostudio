/**
 * Whole-document and pixel operations: Image Size, Canvas Size, Crop, Trim,
 * Image Rotation, Merge Down, Merge Visible, Flatten, selections, and the
 * selection-based pixel edits (copy, clear, fill, layer via copy/cut).
 *
 * Every operation is one history step. Document-wide operations snapshot the
 * document (sizes, layer list, layer fields, guides, selection) before and
 * after; pixel buffers are replaced, never edited in place, so snapshots only
 * hold references.
 */
import { compositeLayer, compositeNormal, nextRevision, fillRGBA, type PSDocument, type Layer, type LayerGroup, type Rect } from './Document';
import type { Guide } from './types';
import type { LayerPixels } from './commands';
import { setLayerPixels } from './commands';
import { uid } from '../util/id';
import * as sel from './selection';
import { renderTransform } from '../transform/transform';
import type { Selection } from './selection';

export interface RGBA { r: number; g: number; b: number; a: number }

// ---------------------------------------------------------------- snapshots

interface DocState {
  width: number; height: number; resolution: number;
  layers: Layer[];
  fields: Layer[];
  guides: Guide[];
  selection: Selection | null;
  activeLayerId: string | null;
  groups: LayerGroup[];
  groupFields: LayerGroup[];
}

function capture(doc: PSDocument): DocState {
  return {
    width: doc.width, height: doc.height, resolution: doc.resolution,
    layers: doc.layers.slice(),
    fields: doc.layers.map((l) => ({ ...l })),
    guides: doc.guides.map((g) => ({ ...g })),
    selection: doc.selection,
    activeLayerId: doc.activeLayerId,
    groups: doc.groups.slice(),
    groupFields: doc.groups.map((g) => ({ ...g })),
  };
}

function restore(doc: PSDocument, s: DocState, resized: boolean): void {
  doc.width = s.width; doc.height = s.height; doc.resolution = s.resolution;
  doc.layers = s.layers.slice();
  s.layers.forEach((l, i) => {
    const f = s.fields[i]!;
    Object.assign(l, f);
    if (!('groupId' in f)) delete l.groupId;
    if (!('linkId' in f)) delete l.linkId;
    l.revision = nextRevision();
  });
  doc.guides = s.guides.map((g) => ({ ...g }));
  doc.selection = s.selection;
  doc.activeLayerId = s.activeLayerId;
  doc.selectedLayerIds = s.activeLayerId ? [s.activeLayerId] : [];
  doc.activeGroupId = null;
  doc.groups = s.groups.slice();
  s.groups.forEach((g, i) => { const f = s.groupFields[i]!; Object.assign(g, f); if (!('parentId' in f)) delete g.parentId; });
  doc.touch(resized ? 'size' : 'layers', true);
}

/** Run a document-wide change as one undoable history step. */
function docChange(doc: PSDocument, label: string, fn: () => void): void {
  const before = capture(doc);
  fn();
  const after = capture(doc);
  const bytes = after.layers.reduce((n, l, i) => n + (after.fields[i]!.pixels !== before.fields[before.layers.indexOf(l)]?.pixels ? l.pixels.byteLength : 0), 0);
  const resized = before.width !== after.width || before.height !== after.height;
  doc.history.push({ label, bytes, do: () => restore(doc, after, resized), undo: () => restore(doc, before, resized) });
}

/** Photoshop's Background layer: the locked bottom layer called "Background". It cannot move or hold transparency. */
export function isBackground(doc: PSDocument, l: Layer): boolean {
  return l.locked && l.name === 'Background' && doc.layers[0] === l;
}

/**
 * Canvas Size extends this layer with the extension colour instead of leaving the new area
 * transparent: the Background layer, or (for opened JPG/PNG files) a bottom layer called
 * "Background" that exactly covers the canvas.
 */
export function extendsWithCanvas(doc: PSDocument, l: Layer): boolean {
  return isBackground(doc, l) || (doc.layers[0] === l && l.name === 'Background' && l.x === 0 && l.y === 0 && l.width === doc.width && l.height === doc.height);
}

// ---------------------------------------------------------------- resampling

interface Taps { start: Int32Array; count: Int32Array; weights: Float32Array; max: number }

/** Triangle filter widened when shrinking (area-correct downsampling, bilinear upsampling). */
function taps(sn: number, dn: number): Taps {
  const scale = dn / sn, support = scale < 1 ? 1 / scale : 1;
  const max = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(dn), count = new Int32Array(dn), weights = new Float32Array(dn * max);
  for (let i = 0; i < dn; i++) {
    const center = (i + 0.5) / scale - 0.5;
    const lo = Math.max(0, Math.ceil(center - support)), hi = Math.min(sn - 1, Math.floor(center + support));
    let sum = 0, n = 0;
    for (let j = lo; j <= hi && n < max; j++, n++) {
      const w = Math.max(0, 1 - Math.abs(j - center) / support);
      weights[i * max + n] = w; sum += w;
    }
    if (sum <= 0) { // degenerate (e.g. 1 px source): take the nearest pixel
      start[i] = Math.min(sn - 1, Math.max(0, Math.round(center))); count[i] = 1; weights[i * max] = 1;
      continue;
    }
    for (let k = 0; k < n; k++) weights[i * max + k]! /= sum;
    start[i] = lo; count[i] = n;
  }
  return { start, count, weights, max };
}

/** Resample an RGBA buffer in premultiplied space (no dark fringes at transparent edges). */
export function resampleRGBA(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  if (sw === dw && sh === dh) return src.slice();
  const tx = taps(sw, dw), ty = taps(sh, dh);
  // horizontal pass → premultiplied floats, dw × sh
  const mid = new Float32Array(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const row = y * sw * 4;
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      const s = tx.start[x]!, n = tx.count[x]!, wo = x * tx.max;
      for (let k = 0; k < n; k++) {
        const i = row + (s + k) * 4, w = tx.weights[wo + k]!, al = src[i + 3]! * w;
        r += src[i]! * al; g += src[i + 1]! * al; b += src[i + 2]! * al; a += al;
      }
      const o = (y * dw + x) * 4;
      mid[o] = r; mid[o + 1] = g; mid[o + 2] = b; mid[o + 3] = a;
    }
  }
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const s = ty.start[y]!, n = ty.count[y]!, wo = y * ty.max;
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < n; k++) {
        const i = ((s + k) * dw + x) * 4, w = ty.weights[wo + k]!;
        r += mid[i]! * w; g += mid[i + 1]! * w; b += mid[i + 2]! * w; a += mid[i + 3]! * w;
      }
      const o = (y * dw + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = a; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- Image Size / Canvas Size

/**
 * Image › Image Size. With resample, every layer (and guide) is scaled to the new pixel size;
 * without, only the resolution changes (the print size changes, the pixels don't).
 */
export function imageSize(doc: PSDocument, width: number, height: number, resolution: number, resample = true): void {
  width = Math.round(width); height = Math.round(height);
  if (width < 1 || height < 1 || width > 30000 || height > 30000) throw new Error(`Image size must be 1–30000 px (got ${width} × ${height})`);
  if (!(resolution > 0)) throw new Error('Resolution must be above 0');
  if (!resample || (width === doc.width && height === doc.height)) {
    if (resolution === doc.resolution) return;
    docChange(doc, 'Image Size', () => { doc.resolution = resolution; });
    return;
  }
  const sx = width / doc.width, sy = height / doc.height;
  docChange(doc, 'Image Size', () => {
    for (const l of doc.layers) {
      const x0 = Math.round(l.x * sx), y0 = Math.round(l.y * sy);
      const w = Math.max(1, Math.round((l.x + l.width) * sx) - x0), h = Math.max(1, Math.round((l.y + l.height) * sy) - y0);
      l.pixels = resampleRGBA(l.pixels, l.width, l.height, w, h);
      l.x = x0; l.y = y0; l.width = w; l.height = h;
    }
    for (const g of doc.guides) g.position *= g.orientation === 'v' ? sx : sy;
    doc.width = width; doc.height = height; doc.resolution = resolution;
    doc.selection = null;
  });
}

/**
 * Image › Canvas Size. `anchor` is where the old image sits in the new canvas: 0 = left/top,
 * 0.5 = centre, 1 = right/bottom. Layers keep all their pixels; the Background layer is cut or
 * extended to the new canvas, new area filled with `fill` (Photoshop's "Canvas extension color").
 */
export function canvasSize(doc: PSDocument, width: number, height: number, anchor: { x: number; y: number }, fill: RGBA): void {
  width = Math.round(width); height = Math.round(height);
  if (width < 1 || height < 1 || width > 30000 || height > 30000) throw new Error(`Canvas size must be 1–30000 px (got ${width} × ${height})`);
  if (width === doc.width && height === doc.height) return;
  const dx = Math.round((width - doc.width) * anchor.x), dy = Math.round((height - doc.height) * anchor.y);
  docChange(doc, 'Canvas Size', () => {
    for (const l of doc.layers) {
      if (extendsWithCanvas(doc, l)) {
        const px = new Uint8ClampedArray(width * height * 4);
        fillRGBA(px, fill.r, fill.g, fill.b, fill.a);
        blit(px, width, height, l.pixels, l.width, l.height, l.x + dx, l.y + dy, true);
        l.pixels = px; l.x = 0; l.y = 0; l.width = width; l.height = height;
      } else { l.x += dx; l.y += dy; }
    }
    for (const g of doc.guides) g.position += g.orientation === 'v' ? dx : dy;
    doc.guides = doc.guides.filter((g) => g.position >= 0 && g.position <= (g.orientation === 'v' ? width : height));
    doc.width = width; doc.height = height;
    doc.selection = null;
  });
}

/** Copy (replace) or composite src into dst at (ox, oy), clipped. */
function blit(dst: Uint8ClampedArray, dw: number, dh: number, src: Uint8ClampedArray, sw: number, sh: number, ox: number, oy: number, replace: boolean, opacity = 1): void {
  const x0 = Math.max(0, ox), x1 = Math.min(dw, ox + sw), y0 = Math.max(0, oy), y1 = Math.min(dh, oy + sh);
  if (x1 <= x0 || y1 <= y0) return;
  for (let y = y0; y < y1; y++) {
    const di = (y * dw + x0) * 4, si = ((y - oy) * sw + (x0 - ox)) * 4, n = (x1 - x0) * 4;
    if (replace) dst.set(src.subarray(si, si + n), di);
    else compositeNormal(dst.subarray(di, di + n), src.subarray(si, si + n), opacity);
  }
}

/** Cut a layer's buffer down to a document rectangle (an empty layer becomes 1×1 transparent). */
function cropLayer(l: Layer, r: Rect): void {
  const x0 = Math.max(l.x, r.x), y0 = Math.max(l.y, r.y);
  const x1 = Math.min(l.x + l.width, r.x + r.width), y1 = Math.min(l.y + l.height, r.y + r.height);
  if (x1 <= x0 || y1 <= y0) { l.pixels = new Uint8ClampedArray(4); l.x = r.x; l.y = r.y; l.width = 1; l.height = 1; return; }
  const w = x1 - x0, h = y1 - y0, px = new Uint8ClampedArray(w * h * 4);
  blit(px, w, h, l.pixels, l.width, l.height, l.x - x0, l.y - y0, true);
  l.pixels = px; l.x = x0; l.y = y0; l.width = w; l.height = h;
}

/** Image › Crop (and Trim): the canvas becomes `rect`; pixels outside it are deleted, as Photoshop does by default. */
export function crop(doc: PSDocument, rect: Rect, label = 'Crop'): void {
  const r = sel.clipRect(rect, doc.width, doc.height);
  if (!r) throw new Error('The crop area is outside the canvas');
  if (r.x === 0 && r.y === 0 && r.width === doc.width && r.height === doc.height) return;
  docChange(doc, label, () => {
    for (const l of doc.layers) { cropLayer(l, r); l.x -= r.x; l.y -= r.y; }
    doc.guides = doc.guides
      .map((g) => ({ ...g, position: g.position - (g.orientation === 'v' ? r.x : r.y) }))
      .filter((g) => g.position >= 0 && g.position <= (g.orientation === 'v' ? r.width : r.height));
    doc.width = r.width; doc.height = r.height;
    doc.selection = null;
  });
}

/**
 * Crop tool box: centre, size and angle in document pixels / degrees (clockwise). The box may
 * reach past the canvas (the canvas grows) and may be rotated (the image is straightened).
 */
export interface CropBox { cx: number; cy: number; width: number; height: number; angle: number }

/** The box covering the whole canvas. */
export function fullCropBox(doc: { width: number; height: number }): CropBox {
  return { cx: doc.width / 2, cy: doc.height / 2, width: doc.width, height: doc.height, angle: 0 };
}

/** Corners of a crop box (top-left, top-right, bottom-right, bottom-left) in document pixels. */
export function cropCorners(b: CropBox): { x: number; y: number }[] {
  const r = (b.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), hw = b.width / 2, hh = b.height / 2;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: b.cx + x! * c - y! * s, y: b.cy + x! * s + y! * c }));
}

/**
 * Straighten: the largest box with the canvas's aspect ratio, centred, turned by `angle`, that
 * still lies completely inside the image (so a straightened photo has no empty corners).
 */
export function straightenBox(W: number, H: number, angle: number): CropBox {
  const r = (angle * Math.PI) / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const k = Math.min(W / (W * c + H * s), H / (W * s + H * c), 1);
  return { cx: W / 2, cy: H / 2, width: Math.max(1, Math.floor(W * k)), height: Math.max(1, Math.floor(H * k)), angle };
}

/**
 * Crop tool: the canvas becomes the (possibly rotated) box. Layers are resampled through the
 * rotation (bilinear, premultiplied, as Free Transform does; an unrotated whole-pixel crop is an
 * exact copy). Pixels outside the new canvas are deleted. The Background layer is filled with
 * `background` where the box reaches past the old image, as in Photoshop.
 */
export function cropBox(doc: PSDocument, box: CropBox, background: RGBA, label = 'Crop'): void {
  const W = Math.round(box.width), H = Math.round(box.height);
  if (W < 1 || H < 1) throw new Error('The crop area is empty');
  if (W > 30000 || H > 30000) throw new Error(`The crop would be ${W} × ${H} px; the limit is 30000 px per side`);
  const angle = ((box.angle % 360) + 360) % 360;
  if (angle === 0) {
    // unrotated: whole-pixel origin, so this is an exact copy (and it may extend the canvas)
    const x0 = Math.round(box.cx - box.width / 2), y0 = Math.round(box.cy - box.height / 2);
    if (x0 === 0 && y0 === 0 && W === doc.width && H === doc.height) return;
  }
  // document → new canvas: p' = R(−angle)(p − C) + (W/2, H/2)
  const r = (-box.angle * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const rot = angle === 0 ? 0 : -box.angle;
  // for an unrotated crop keep the origin on whole pixels
  const C = angle === 0 ? { x: Math.round(box.cx - box.width / 2) + W / 2, y: Math.round(box.cy - box.height / 2) + H / 2 } : { x: box.cx, y: box.cy };
  const map = (p: { x: number; y: number }) => {
    const dx = p.x - C.x, dy = p.y - C.y;
    return { x: dx * cos - dy * sin + W / 2, y: dx * sin + dy * cos + H / 2 };
  };
  const canvas: Rect = { x: 0, y: 0, width: W, height: H };
  docChange(doc, label, () => {
    for (const l of doc.layers) {
      const fillBg = extendsWithCanvas(doc, l);
      const src: Rect = { x: l.x, y: l.y, width: l.width, height: l.height };
      const c = map({ x: l.x + l.width / 2, y: l.y + l.height / 2 });
      const t = { source: src, cx: c.x, cy: c.y, sx: 1, sy: 1, rotation: rot };
      const out = renderTransform(l, t);
      l.pixels = out.pixels; l.x = out.x; l.y = out.y; l.width = out.width; l.height = out.height;
      cropLayer(l, canvas);
      if (fillBg) {
        const px = new Uint8ClampedArray(W * H * 4);
        fillRGBA(px, background.r, background.g, background.b, 255);
        blit(px, W, H, l.pixels, l.width, l.height, l.x, l.y, false);
        l.pixels = px; l.x = 0; l.y = 0; l.width = W; l.height = H;
      }
    }
    // guides survive an unrotated crop (shifted); a rotated one would turn them, so they are dropped
    doc.guides = angle !== 0 ? [] : doc.guides
      .map((g) => ({ ...g, position: g.orientation === 'v' ? map({ x: g.position, y: 0 }).x : map({ x: 0, y: g.position }).y }))
      .filter((g) => g.position >= 0 && g.position <= (g.orientation === 'v' ? W : H));
    doc.width = W; doc.height = H;
    doc.selection = null;
  });
}

export type TrimBasis = 'transparent' | 'top-left' | 'bottom-right';

/** The rectangle Image › Trim would keep, or null when there is nothing to trim to. */
export function trimRect(doc: PSDocument, basis: TrimBasis, sides = { top: true, left: true, bottom: true, right: true }): Rect | null {
  const W = doc.width, H = doc.height, c = doc.composite();
  const ref = basis === 'top-left' ? 0 : (W * H - 1) * 4;
  const keep = (i: number) => basis === 'transparent' ? c[i + 3]! > 0
    : c[i] !== c[ref] || c[i + 1] !== c[ref + 1] || c[i + 2] !== c[ref + 2] || c[i + 3] !== c[ref + 3];
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!keep((y * W + x) * 4)) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  const x0 = sides.left ? minX : 0, y0 = sides.top ? minY : 0;
  const x1 = sides.right ? maxX + 1 : W, y1 = sides.bottom ? maxY + 1 : H;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// ---------------------------------------------------------------- Image Rotation

export type Rotation = 'cw' | 'ccw' | '180' | 'flip-h' | 'flip-v';

const ROTATION_LABEL: Record<Rotation, string> = {
  cw: 'Rotate Canvas 90° Clockwise', ccw: 'Rotate Canvas 90° Counter Clockwise', '180': 'Rotate Canvas 180°',
  'flip-h': 'Flip Canvas Horizontal', 'flip-v': 'Flip Canvas Vertical',
};

/** Image › Image Rotation: every layer and guide turns with the canvas. Lossless (pixels are moved, not resampled). */
export function rotateCanvas(doc: PSDocument, kind: Rotation): void {
  const W = doc.width, H = doc.height, quarter = kind === 'cw' || kind === 'ccw';
  docChange(doc, ROTATION_LABEL[kind], () => {
    for (const l of doc.layers) {
      const { width: w, height: h, pixels: p } = l;
      const nw = quarter ? h : w, nh = quarter ? w : h;
      const out = new Uint8ClampedArray(p.length);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        let ni: number, nj: number;
        switch (kind) {
          case 'cw': ni = h - 1 - j; nj = i; break;
          case 'ccw': ni = j; nj = w - 1 - i; break;
          case '180': ni = w - 1 - i; nj = h - 1 - j; break;
          case 'flip-h': ni = w - 1 - i; nj = j; break;
          default: ni = i; nj = h - 1 - j;
        }
        const s = (j * w + i) * 4, d = (nj * nw + ni) * 4;
        out[d] = p[s]!; out[d + 1] = p[s + 1]!; out[d + 2] = p[s + 2]!; out[d + 3] = p[s + 3]!;
      }
      const { x, y } = l;
      switch (kind) {
        case 'cw': l.x = H - (y + h); l.y = x; break;
        case 'ccw': l.x = y; l.y = W - (x + w); break;
        case '180': l.x = W - (x + w); l.y = H - (y + h); break;
        case 'flip-h': l.x = W - (x + w); break;
        default: l.y = H - (y + h);
      }
      l.pixels = out; l.width = nw; l.height = nh;
    }
    doc.guides = doc.guides.map((g): Guide => {
      const v = g.orientation === 'v', p = g.position;
      switch (kind) {
        case 'cw': return v ? { ...g, orientation: 'h', position: p } : { ...g, orientation: 'v', position: H - p };
        case 'ccw': return v ? { ...g, orientation: 'h', position: W - p } : { ...g, orientation: 'v', position: p };
        case '180': return { ...g, position: v ? W - p : H - p };
        case 'flip-h': return v ? { ...g, position: W - p } : g;
        default: return v ? g : { ...g, position: H - p };
      }
    });
    if (quarter) { doc.width = H; doc.height = W; }
    doc.selection = null;
  });
}

// ---------------------------------------------------------------- merging

/** Union of two layers' rectangles. */
function union(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  return { x: x0, y: y0, width: Math.max(a.x + a.width, b.x + b.width) - x0, height: Math.max(a.y + a.height, b.y + b.height) - y0 };
}

/** Layer › Merge Down (Ctrl+E): the active layer is composited into the one below. Returns an error message, or null. */
export function mergeDown(doc: PSDocument, id: string): string | null {
  const i = doc.layers.findIndex((l) => l.id === id);
  if (i < 0) return 'No layer is selected.';
  if (i === 0) return 'There is no layer below to merge into.';
  const top = doc.layers[i]!, below = doc.layers[i - 1]!;
  if (!below.visible) return `"${below.name}" is hidden. Show it to merge into it.`;
  if (below.locked && !isBackground(doc, below)) return `"${below.name}" is locked.`;
  docChange(doc, 'Merge Down', () => {
    if (top.visible && top.opacity > 0) {
      const r = isBackground(doc, below) ? { x: 0, y: 0, width: doc.width, height: doc.height } : union(below, top);
      const px = new Uint8ClampedArray(r.width * r.height * 4);
      blit(px, r.width, r.height, below.pixels, below.width, below.height, below.x - r.x, below.y - r.y, true);
      blit(px, r.width, r.height, top.pixels, top.width, top.height, top.x - r.x, top.y - r.y, false, top.opacity);
      below.pixels = px; below.x = r.x; below.y = r.y; below.width = r.width; below.height = r.height;
    }
    doc.layers.splice(i, 1);
    doc.activeLayerId = below.id;
  });
  return null;
}

/** Composite visible layers into one buffer covering all of them (Merge Visible keeps pixels past the canvas). */
function compositeVisible(doc: PSDocument, layers: Layer[]): { rect: Rect; pixels: Uint8ClampedArray } | null {
  const vis = layers.filter((l) => doc.isLayerShown(l) && shownOpacity(doc, l) > 0);
  if (!vis.length) return null;
  const rect = vis.slice(1).reduce<Rect>((r, l) => union(r, l), { x: vis[0]!.x, y: vis[0]!.y, width: vis[0]!.width, height: vis[0]!.height });
  if (rect.width * rect.height > 30000 * 30000) return null;
  const px = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (const l of vis) blit(px, rect.width, rect.height, l.pixels, l.width, l.height, l.x - rect.x, l.y - rect.y, false, shownOpacity(doc, l));
  return { rect, pixels: px };
}

/** A layer's opacity times the opacity of the groups it is in. */
function shownOpacity(doc: PSDocument, l: Layer): number {
  return doc.groupChain(l.groupId).reduce((o, g) => o * g.opacity, l.opacity);
}

/** Layer › Merge Layers (Ctrl+E with several layers selected): into the bottom one of them. Hidden ones are dropped. */
export function mergeLayers(doc: PSDocument, ids: string[]): string | null {
  const layers = doc.layers.filter((l) => ids.includes(l.id));
  if (layers.length < 2) return 'Select at least two layers to merge.';
  const target = layers[0]!;
  if (doc.isLayerLocked(target) && !isBackground(doc, target)) return `"${target.name}" is locked.`;
  const c = compositeVisible(doc, layers);
  docChange(doc, 'Merge Layers', () => {
    if (c) {
      const r = isBackground(doc, target) ? { x: 0, y: 0, width: doc.width, height: doc.height } : c.rect;
      const px = r === c.rect ? c.pixels : new Uint8ClampedArray(r.width * r.height * 4);
      if (r !== c.rect) blit(px, r.width, r.height, c.pixels, c.rect.width, c.rect.height, c.rect.x, c.rect.y, true);
      Object.assign(target, { pixels: px, x: r.x, y: r.y, width: r.width, height: r.height, opacity: 1, visible: true });
    }
    const gone = new Set(layers.slice(1));
    doc.layers = doc.layers.filter((l) => !gone.has(l));
    doc.activeLayerId = target.id;
  });
  return null;
}

/** Layer › Merge Visible (Shift+Ctrl+E): visible layers become one; hidden layers stay as they are. */
export function mergeVisible(doc: PSDocument): string | null {
  const vis = doc.layers.filter((l) => doc.isLayerShown(l));
  if (vis.length < 2) return 'Merge Visible needs at least two visible layers.';
  const c = compositeVisible(doc, doc.layers);
  if (!c) return 'There is nothing visible to merge.';
  docChange(doc, 'Merge Visible', () => {
    const target = vis[0]!; // keeps the bottom visible layer's name and place
    const r = isBackground(doc, target) ? { x: 0, y: 0, width: doc.width, height: doc.height } : c.rect;
    const px = r === c.rect ? c.pixels : new Uint8ClampedArray(r.width * r.height * 4);
    if (r !== c.rect) blit(px, r.width, r.height, c.pixels, c.rect.width, c.rect.height, c.rect.x, c.rect.y, true);
    Object.assign(target, { pixels: px, x: r.x, y: r.y, width: r.width, height: r.height, opacity: 1, blendMode: 'normal' as const });
    const merged = new Set(vis);
    doc.layers = doc.layers.filter((l) => !merged.has(l) || l === target);
    delete target.groupId; // the merged result sits at the top level
    doc.activeLayerId = target.id;
  });
  return null;
}

/** Layer › Flatten Image: one locked white "Background" layer the size of the canvas. Hidden layers are discarded. */
export function flatten(doc: PSDocument): void {
  docChange(doc, 'Flatten Image', () => {
    const W = doc.width, H = doc.height, px = new Uint8ClampedArray(W * H * 4);
    fillRGBA(px, 255, 255, 255, 255);
    // the full composite (with groups) laid over white
    const top = doc.composite();
    compositeLayer(px, W, H, { ...doc.createRasterLayer('t'), pixels: top, x: 0, y: 0, width: W, height: H });
    const bg = doc.createRasterLayer('Background');
    bg.pixels = px; bg.locked = true;
    doc.layers = [bg];
    doc.groups = [];
    doc.activeLayerId = bg.id;
  });
}

// ---------------------------------------------------------------- selections

/** Replace the selection as one history step ("Rectangular Marquee", "Deselect", …). */
export function setSelection(doc: PSDocument, next: Selection | null, label: string): void {
  const prev = doc.selection;
  if (prev === next) return;
  const prevLast = doc.lastSelection, nextLast = next ? prevLast : prev ?? prevLast;
  const apply = (s: Selection | null, last: Selection | null) => { doc.selection = s; doc.lastSelection = last; doc.touch('selection'); };
  doc.history.push({ label, bytes: next ? next.mask.byteLength : 0, do: () => apply(next, nextLast), undo: () => apply(prev, prevLast) });
}

// ---------------------------------------------------------------- pixel edits under a selection

/** The area an edit covers: the selection bounds, or the whole canvas when nothing is selected. */
function editArea(doc: PSDocument): Rect {
  return doc.selection ? doc.selection.bounds : { x: 0, y: 0, width: doc.width, height: doc.height };
}

/** Selection coverage (0..1) at a document pixel; 1 everywhere when nothing is selected. */
function coverage(doc: PSDocument): (x: number, y: number) => number {
  const s = doc.selection;
  if (!s) return (x, y) => (x >= 0 && y >= 0 && x < doc.width && y < doc.height ? 1 : 0);
  return (x, y) => (x >= 0 && y >= 0 && x < s.width && y < s.height ? s.mask[y * s.width + x]! / 255 : 0);
}

/**
 * The selected pixels of a layer (alpha scaled by the selection), trimmed to their content.
 * Without a selection, the layer's pixels on the canvas. Null when nothing would be copied.
 */
export function copyPixels(doc: PSDocument, l: Layer): LayerPixels | null {
  const a = editArea(doc), cov = coverage(doc);
  const x0 = Math.max(a.x, l.x), y0 = Math.max(a.y, l.y);
  const x1 = Math.min(a.x + a.width, l.x + l.width), y1 = Math.min(a.y + a.height, l.y + l.height);
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, px = new Uint8ClampedArray(w * h * 4);
  let any = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = cov(x0 + x, y0 + y);
    if (c <= 0) continue;
    const s = ((y0 + y - l.y) * l.width + (x0 + x - l.x)) * 4, d = (y * w + x) * 4;
    const al = l.pixels[s + 3]! * c;
    if (al <= 0) continue;
    px[d] = l.pixels[s]!; px[d + 1] = l.pixels[s + 1]!; px[d + 2] = l.pixels[s + 2]!; px[d + 3] = al;
    any = true;
  }
  return any ? trimPixels({ x: x0, y: y0, width: w, height: h, pixels: px }) : null;
}

/** Copy Merged (Shift+Ctrl+C): the selected area of everything visible. */
export function copyMerged(doc: PSDocument): LayerPixels | null {
  const flat = doc.createRasterLayer('merged');
  flat.pixels = doc.composite().slice();
  return copyPixels(doc, flat);
}

/** Shrink a buffer to its non-transparent pixels. */
export function trimPixels(p: LayerPixels): LayerPixels | null {
  let minX = p.width, minY = p.height, maxX = -1, maxY = -1;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    if (p.pixels[(y * p.width + x) * 4 + 3]! === 0) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  if (minX === 0 && minY === 0 && maxX === p.width - 1 && maxY === p.height - 1) return p;
  const w = maxX - minX + 1, h = maxY - minY + 1, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) px.set(p.pixels.subarray(((minY + y) * p.width + minX) * 4, ((minY + y) * p.width + minX + w) * 4), y * w * 4);
  return { x: p.x + minX, y: p.y + minY, width: w, height: h, pixels: px };
}

/**
 * Delete / Cut: remove the selected pixels. On the Background layer (which cannot be
 * transparent) they are filled with the background colour instead, as in Photoshop.
 */
export function clearSelected(doc: PSDocument, l: Layer, background: RGBA, label = 'Clear'): void {
  docChange(doc, label, () => clearInPlace(doc, l, background));
}
/**
 * Edit › Fill (and Alt/Ctrl+Backspace): paint a colour into the selection (or the whole canvas).
 * The layer grows to cover the area if needed. preserveTransparency only tints existing pixels.
 */
export function fillSelected(doc: PSDocument, l: Layer, color: RGBA, opacity = 1, preserveTransparency = false, label = 'Fill'): void {
  const area = sel.clipRect(editArea(doc), doc.width, doc.height);
  if (!area) return;
  const r = preserveTransparency ? { x: l.x, y: l.y, width: l.width, height: l.height } : union(l, area);
  let px = l.pixels;
  if (r.x !== l.x || r.y !== l.y || r.width !== l.width || r.height !== l.height) {
    px = new Uint8ClampedArray(r.width * r.height * 4);
    blit(px, r.width, r.height, l.pixels, l.width, l.height, l.x - r.x, l.y - r.y, true);
  } else px = px.slice();
  const cov = coverage(doc), src = new Uint8ClampedArray(4);
  const x0 = Math.max(area.x, r.x), y0 = Math.max(area.y, r.y);
  const x1 = Math.min(area.x + area.width, r.x + r.width), y1 = Math.min(area.y + area.height, r.y + r.height);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = cov(x, y) * opacity;
    if (c <= 0) continue;
    const i = ((y - r.y) * r.width + (x - r.x)) * 4;
    if (preserveTransparency) {
      const a0 = px[i + 3]!;
      if (a0 === 0) continue;
      const k = c * (color.a / 255);
      px[i] = px[i]! + (color.r - px[i]!) * k; px[i + 1] = px[i + 1]! + (color.g - px[i + 1]!) * k; px[i + 2] = px[i + 2]! + (color.b - px[i + 2]!) * k;
    } else {
      src[0] = color.r; src[1] = color.g; src[2] = color.b; src[3] = color.a;
      compositeNormal(px.subarray(i, i + 4), src, c);
    }
  }
  setLayerPixels(doc, l.id, { ...r, pixels: px }, label);
}

/** Add pixels as a new layer above the active one (Paste, Layer via Copy). */
export function addPixelsLayer(doc: PSDocument, name: string, p: LayerPixels, label: string): Layer {
  const layer: Layer = {
    id: uid('layer'), kind: 'raster', name, visible: true, locked: false, opacity: 1, blendMode: 'normal',
    x: p.x, y: p.y, width: p.width, height: p.height, pixels: p.pixels, revision: nextRevision(),
  };
  docChange(doc, label, () => {
    const i = doc.layers.findIndex((l) => l.id === doc.activeLayerId);
    doc.layers.splice(i >= 0 ? i + 1 : doc.layers.length, 0, layer);
    doc.activeLayerId = layer.id;
  });
  return layer;
}

/** Name for the next "Layer N". */
export function nextLayerName(doc: PSDocument): string {
  let n = 1;
  for (const l of doc.layers) { const m = /^Layer (\d+)$/.exec(l.name); if (m) n = Math.max(n, Number(m[1]) + 1); }
  return `Layer ${n}`;
}

/** Layer › New › Layer via Copy (Ctrl+J with a selection) / via Cut (Shift+Ctrl+J). Returns an error message, or null. */
export function layerVia(doc: PSDocument, cut: boolean, background: RGBA): string | null {
  const l = doc.layers.find((x) => x.id === doc.activeLayerId);
  if (!l) return 'No layer is selected.';
  if (cut && l.locked && !isBackground(doc, l)) return `"${l.name}" is locked.`;
  const p = copyPixels(doc, l);
  if (!p) return 'The selected area is empty.';
  // As in Photoshop the selection goes away (Select › Reselect brings it back), so the Move tool
  // then moves and auto-selects whole layers instead of the selected pixels.
  const name = nextLayerName(doc);
  if (doc.selection) doc.lastSelection = doc.selection;
  docChange(doc, cut ? 'Layer via Cut' : 'Layer via Copy', () => {
    if (cut) clearInPlace(doc, l, background);
    const layer: Layer = { id: uid('layer'), kind: 'raster', name, visible: true, locked: false, opacity: 1, blendMode: 'normal', ...p, revision: nextRevision() };
    doc.layers.splice(doc.layers.indexOf(l) + 1, 0, layer);
    doc.activeLayerId = layer.id;
    if (l.groupId) layer.groupId = l.groupId;
    doc.selection = null;
  });
  return null;
}

/**
 * The layer's pixels with the selection removed (same bounds). On the Background layer the
 * hole is filled with the background colour, since it cannot hold transparency.
 */
export function clearedPixels(doc: PSDocument, l: Layer, background: RGBA): Uint8ClampedArray {
  const cov = coverage(doc), a = editArea(doc), px = l.pixels.slice();
  const bg = isBackground(doc, l), src = new Uint8ClampedArray([background.r, background.g, background.b, 255]);
  const x0 = Math.max(a.x, l.x), x1 = Math.min(a.x + a.width, l.x + l.width);
  const y0 = Math.max(a.y, l.y), y1 = Math.min(a.y + a.height, l.y + l.height);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = cov(x, y);
    if (c <= 0) continue;
    const i = ((y - l.y) * l.width + (x - l.x)) * 4;
    if (bg) compositeNormal(px.subarray(i, i + 4), src, c);
    else px[i + 3] = px[i + 3]! * (1 - c);
  }
  return px;
}

/** Remove the selected pixels from a layer directly (inside a docChange). */
function clearInPlace(doc: PSDocument, l: Layer, background: RGBA): void {
  l.pixels = clearedPixels(doc, l, background);
}

/**
 * Move tool with a selection: the selected pixels (`piece`, from copyPixels) move by (dx, dy)
 * and the selection moves with them. With `duplicate` (Alt-drag) the original stays.
 */
export function moveSelectedPixels(doc: PSDocument, l: Layer, piece: LayerPixels, dx: number, dy: number, background: RGBA, duplicate: boolean): void {
  dx = Math.round(dx); dy = Math.round(dy);
  if (dx === 0 && dy === 0 && !duplicate) return;
  docChange(doc, duplicate ? 'Duplicate' : 'Move', () => {
    const base = duplicate ? l.pixels : clearedPixels(doc, l, background);
    const moved = { x: piece.x + dx, y: piece.y + dy, width: piece.width, height: piece.height };
    const r = isBackground(doc, l) ? { x: 0, y: 0, width: doc.width, height: doc.height } : union(l, moved);
    const px = new Uint8ClampedArray(r.width * r.height * 4);
    blit(px, r.width, r.height, base, l.width, l.height, l.x - r.x, l.y - r.y, true);
    blit(px, r.width, r.height, piece.pixels, piece.width, piece.height, moved.x - r.x, moved.y - r.y, false);
    l.pixels = px; l.x = r.x; l.y = r.y; l.width = r.width; l.height = r.height;
    if (doc.selection) doc.selection = sel.translate(doc.selection, dx, dy);
  });
}