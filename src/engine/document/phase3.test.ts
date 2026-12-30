/**
 * Phase 3 acceptance: selection boolean ops (incl. Lasso / Polygonal Lasso polygons), crop and
 * straighten, and the Free Transform round trip (error < 0.5 px).
 */
import { describe, it, expect } from 'vitest';
import { PSDocument, type Layer } from './Document';
import * as ops from './imageOps';
import * as sel from './selection';
import { addLayer, addGuide } from './commands';
import * as xf from '../transform/transform';

const WHITE = { r: 255, g: 255, b: 255, a: 255 }, RED = { r: 255, g: 0, b: 0, a: 255 };
const doc = (w = 10, h = 6, background: 'white' | 'transparent' = 'white') =>
  new PSDocument({ name: 't', width: w, height: h, resolution: 300, colorMode: 'RGB', bitDepth: 8, background });
const sum = (m: Uint8ClampedArray) => m.reduce((a, v) => a + v, 0) / 255;

function fill(l: Layer, x: number, y: number, w: number, h: number, c = RED) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const k = ((j - l.y) * l.width + (i - l.x)) * 4;
    l.pixels[k] = c.r; l.pixels[k + 1] = c.g; l.pixels[k + 2] = c.b; l.pixels[k + 3] = c.a;
  }
}

describe('polygon selections (Lasso, Polygonal Lasso)', () => {
  it('an axis-aligned square equals the rectangular marquee exactly', () => {
    const sq = [{ x: 2, y: 3 }, { x: 9, y: 3 }, { x: 9, y: 8 }, { x: 2, y: 8 }];
    const r = sel.rectMask(12, 12, { x: 2, y: 3, width: 7, height: 5 });
    expect(Array.from(sel.polygonMask(12, 12, sq, true))).toEqual(Array.from(r));
    expect(Array.from(sel.polygonMask(12, 12, sq, false))).toEqual(Array.from(r));
    // drawn the other way round (counter-clockwise) it is the same selection
    expect(Array.from(sel.polygonMask(12, 12, [...sq].reverse(), true))).toEqual(Array.from(r));
  });

  it('a triangle covers its area, with anti-aliased edges', () => {
    const tri = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 0, y: 40 }];
    const aa = sel.polygonMask(40, 40, tri, true), hard = sel.polygonMask(40, 40, tri, false);
    expect(Math.abs(sum(aa) - 800)).toBeLessThan(2); // area = 40·40/2
    expect(Math.abs(sum(hard) - 800)).toBeLessThan(25);
    expect(aa.some((v) => v > 0 && v < 255)).toBe(true); // partial pixels on the diagonal
    expect(hard.every((v) => v === 0 || v === 255)).toBe(true);
    expect(aa[0]).toBe(255);
    expect(aa[39 * 40 + 39]).toBe(0);
  });

  it('self-crossing freehand outlines use non-zero winding; points off the canvas are clipped', () => {
    // a bow tie: two triangles meeting in the middle
    const bow = [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 0, y: 20 }];
    const m = sel.polygonMask(20, 20, bow, true);
    expect(m[10 * 20 + 2]).toBe(255); // left wing
    expect(m[2 * 20 + 10]).toBe(0);   // top notch is outside
    const off = sel.polygonMask(10, 10, [{ x: -5, y: -5 }, { x: 15, y: -5 }, { x: 15, y: 15 }, { x: -5, y: 15 }], true);
    expect(off.every((v) => v === 255)).toBe(true);
    expect(sel.polygonMask(10, 10, [{ x: 1, y: 1 }, { x: 5, y: 5 }], true).every((v) => v === 0)).toBe(true);
  });

  it('boolean ops combine lasso shapes with other selections', () => {
    const W = 20, H = 20;
    const rect = sel.fromMask(sel.rectMask(W, H, { x: 0, y: 0, width: 10, height: 20 }), W, H);
    const lasso = sel.polygonMask(W, H, [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }], true);
    expect(sel.combine(rect, lasso, W, H, 'add')!.bounds).toEqual({ x: 0, y: 0, width: 15, height: 20 });
    expect(sel.combine(rect, lasso, W, H, 'intersect')!.bounds).toEqual({ x: 5, y: 5, width: 5, height: 10 });
    const sub = sel.combine(rect, lasso, W, H, 'subtract')!;
    expect(sel.isSelectedAt(sub, 2, 10)).toBe(true);
    expect(sel.isSelectedAt(sub, 7, 10)).toBe(false);
    // A ∪ B minus B, intersected with A again, is A minus B
    const again = sel.combine(sel.combine(rect, lasso, W, H, 'add'), lasso, W, H, 'subtract')!;
    expect(Array.from(again.mask)).toEqual(Array.from(sub.mask));
    // marching ants: the outline of a square is its 4 sides
    const sq = sel.fromMask(sel.polygonMask(W, H, [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }]), W, H)!;
    expect(Array.from(sel.outline(sq))).toEqual([2, 2, 6, 2, 2, 6, 6, 6, 2, 2, 2, 6, 6, 2, 6, 6]);
  });

  it('a full A4 300 ppi freehand lasso is fast', () => {
    const W = 2480, H = 3508, pts = [];
    for (let i = 0; i < 4000; i++) { const a = (i / 4000) * Math.PI * 2; pts.push({ x: 1240 + Math.cos(a) * 1100 * (1 + 0.05 * Math.sin(a * 37)), y: 1754 + Math.sin(a) * 1600 }); }
    const t = performance.now();
    const m = sel.polygonMask(W, H, pts, true);
    expect(performance.now() - t).toBeLessThan(4000);
    expect(m[1754 * W + 1240]).toBe(255);
  });
});

describe('Crop tool (cropBox) and Straighten', () => {
  it('an unrotated box crops exactly like Image › Crop, guides shift', () => {
    const d = doc(10, 6);
    const l = addLayer(d, 'L'); fill(l, 0, 0, 10, 6, WHITE); fill(l, 3, 2, 2, 2);
    addGuide(d, 'v', 4);
    ops.cropBox(d, { cx: 4, cy: 3, width: 4, height: 4, angle: 0 }, WHITE);
    expect([d.width, d.height]).toEqual([4, 4]);
    expect(d.sampleComposite(1, 1)).toEqual([255, 0, 0, 255]); // was (3, 2)
    expect(d.sampleComposite(0, 0)).toEqual([255, 255, 255, 255]);
    expect(d.guides[0]!.position).toBe(2);
    d.history.undo();
    expect([d.width, d.height]).toEqual([10, 6]);
    expect(d.sampleComposite(3, 2)).toEqual([255, 0, 0, 255]);
  });

  it('a box past the canvas grows it; the Background is filled with the background colour', () => {
    const d = doc(4, 4);
    const bg = d.layers[0]!;
    fill(bg, 0, 0, 4, 4, RED);
    ops.cropBox(d, { cx: 3, cy: 2, width: 6, height: 4, angle: 0 }, { r: 0, g: 0, b: 255, a: 255 });
    expect([d.width, d.height]).toEqual([6, 4]);
    expect(d.sampleComposite(0, 0)).toEqual([255, 0, 0, 255]);
    expect(d.sampleComposite(5, 0)).toEqual([0, 0, 255, 255]);
    expect([bg.width, bg.height]).toEqual([6, 4]);
  });

  it('a 90° box matches Image Rotation; a whole-canvas box is a no-op', () => {
    const mk = () => { const d = doc(6, 4, 'transparent'); const l = addLayer(d, 'L'); fill(l, 0, 0, 2, 1); return d; };
    const a = mk(), b = mk();
    ops.cropBox(a, { cx: 3, cy: 2, width: 4, height: 6, angle: 90 }, WHITE);
    ops.rotateCanvas(b, 'ccw');
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      expect(a.sampleComposite(x, y)![3]! > 128).toBe(b.sampleComposite(x, y)![3]! > 128);
    }
    const c = mk(), n = c.history.position;
    ops.cropBox(c, ops.fullCropBox(c), WHITE);
    expect(c.history.position).toBe(n);
  });

  it('straighten keeps the canvas ratio and leaves no empty corners', () => {
    const b = ops.straightenBox(3000, 2000, 5);
    expect(Math.abs(b.width / b.height - 1.5)).toBeLessThan(0.002);
    expect(b.width).toBeLessThan(3000);
    // every corner of the box is inside the original image
    for (const p of ops.cropCorners(b)) {
      expect(p.x).toBeGreaterThanOrEqual(-0.5); expect(p.x).toBeLessThanOrEqual(3000.5);
      expect(p.y).toBeGreaterThanOrEqual(-0.5); expect(p.y).toBeLessThanOrEqual(2000.5);
    }
    expect(ops.straightenBox(300, 200, 0)).toEqual({ cx: 150, cy: 100, width: 300, height: 200, angle: 0 });
    // the result after a real straighten crop is fully opaque (no transparent corners)
    const d = doc(120, 80, 'transparent');
    const l = addLayer(d, 'L'); fill(l, 0, 0, 120, 80);
    ops.cropBox(d, ops.straightenBox(120, 80, -7), WHITE);
    const c = d.composite();
    let clear = 0;
    for (let i = 3; i < c.length; i += 4) if (c[i]! < 250) clear++;
    expect(clear).toBeLessThanOrEqual(2 * (d.width + d.height) * 0.02); // edge pixels only
  });
});

describe('Free Transform round trip', () => {
  it('rotate + scale, then the inverse transform, puts a dot back within 0.5 px', () => {
    const d = doc(200, 200, 'transparent');
    const l = addLayer(d, 'L');
    fill(l, 60, 90, 6, 6); // dot centred at (63, 93)
    const src = { x: 0, y: 0, width: 200, height: 200 };
    const t1: xf.TransformState = { source: src, cx: 110, cy: 95, sx: 1.3, sy: 1.3, rotation: 30 };
    const once = xf.renderTransform(l, t1);
    const mid = { ...l, ...once };
    const m1 = xf.transformMatrix(t1), inv = xf.invert(m1);
    // the inverse expressed as a TransformState on the transformed buffer
    const back: xf.TransformState = { source: { x: once.x, y: once.y, width: once.width, height: once.height }, cx: 0, cy: 0, sx: 1 / 1.3, sy: 1 / 1.3, rotation: -30 };
    const c0 = xf.apply(inv, { x: once.x + once.width / 2, y: once.y + once.height / 2 });
    back.cx = c0.x; back.cy = c0.y;
    const twice = xf.renderTransform(mid as Layer, back);
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < twice.height; y++) for (let x = 0; x < twice.width; x++) {
      const a = twice.pixels[(y * twice.width + x) * 4 + 3]!;
      sx += (twice.x + x + 0.5) * a; sy += (twice.y + y + 0.5) * a; n += a;
    }
    expect(Math.hypot(sx / n - 63, sy / n - 93)).toBeLessThan(0.5);
    // and the matrices compose to the identity
    const p = xf.apply(inv, xf.apply(m1, { x: 17.25, y: 141.5 }));
    expect(Math.hypot(p.x - 17.25, p.y - 141.5)).toBeLessThan(1e-9);
  });
});
