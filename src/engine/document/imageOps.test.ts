import { describe, it, expect } from 'vitest';
import { PSDocument, type Layer } from './Document';
import * as ops from './imageOps';
import * as sel from './selection';
import { addLayer, addGuide } from './commands';

const WHITE = { r: 255, g: 255, b: 255, a: 255 }, RED = { r: 255, g: 0, b: 0, a: 255 }, BLUE = { r: 0, g: 0, b: 255, a: 255 };
const doc = (w = 10, h = 6, background: 'white' | 'transparent' = 'white') =>
  new PSDocument({ name: 't', width: w, height: h, resolution: 300, colorMode: 'RGB', bitDepth: 8, background });

const at = (l: Layer, x: number, y: number) => { // document coordinates
  const i = ((y - l.y) * l.width + (x - l.x)) * 4;
  return Array.from(l.pixels.subarray(i, i + 4));
};
const comp = (d: PSDocument, x: number, y: number) => d.sampleComposite(x, y);

/** Paint a solid rectangle on a layer (no history). */
function paint(l: Layer, x: number, y: number, w: number, h: number, c = RED) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const k = ((j - l.y) * l.width + (i - l.x)) * 4;
    l.pixels[k] = c.r; l.pixels[k + 1] = c.g; l.pixels[k + 2] = c.b; l.pixels[k + 3] = c.a;
  }
}

describe('selections', () => {
  it('rect, ellipse, add/subtract/intersect, inverse', () => {
    const a = sel.fromMask(sel.rectMask(10, 10, { x: 1, y: 1, width: 4, height: 4 }), 10, 10)!;
    expect(a.bounds).toEqual({ x: 1, y: 1, width: 4, height: 4 });
    const b = sel.rectMask(10, 10, { x: 3, y: 3, width: 4, height: 4 });
    expect(sel.combine(a, b, 10, 10, 'add')!.bounds).toEqual({ x: 1, y: 1, width: 6, height: 6 });
    expect(sel.combine(a, b, 10, 10, 'intersect')!.bounds).toEqual({ x: 3, y: 3, width: 2, height: 2 });
    const sub = sel.combine(a, b, 10, 10, 'subtract')!;
    expect(sel.isSelectedAt(sub, 1, 1)).toBe(true);
    expect(sel.isSelectedAt(sub, 4, 4)).toBe(false);
    expect(sel.combine(null, b, 10, 10, 'subtract')).toBeNull();
    const inv = sel.invert(a, 10, 10)!;
    expect(sel.isSelectedAt(inv, 0, 0)).toBe(true);
    expect(sel.isSelectedAt(inv, 2, 2)).toBe(false);
    const e = sel.ellipseMask(20, 20, { x: 0, y: 0, width: 20, height: 20 });
    expect(e[10 * 20 + 10]).toBe(255);
    expect(e[0]).toBe(0);
    expect(e.some((v) => v > 0 && v < 255)).toBe(true); // anti-aliased edge
  });

  it('expand, contract, border, feather and translate', () => {
    const s = sel.fromMask(sel.rectMask(30, 30, { x: 10, y: 10, width: 10, height: 10 }), 30, 30)!;
    expect(sel.expand(s, 3)!.bounds).toEqual({ x: 7, y: 7, width: 16, height: 16 });
    expect(sel.contract(s, 3)!.bounds).toEqual({ x: 13, y: 13, width: 4, height: 4 });
    expect(sel.contract(s, 6)).toBeNull();
    const b = sel.border(s, 4)!;
    expect(sel.isSelectedAt(b, 15, 15)).toBe(false);
    expect(sel.isSelectedAt(b, 10, 15)).toBe(true);
    const f = sel.feather(s, 4)!;
    expect(f.bounds.x).toBeLessThan(10);
    expect(f.mask[15 * 30 + 15]).toBeGreaterThan(200);
    expect(sel.translate(s, 15, 0)!.bounds).toEqual({ x: 25, y: 10, width: 5, height: 10 });
    expect(sel.translate(s, 25, 0)).toBeNull();
  });

  it('outline traces the edge of a rectangle as 4 merged segments', () => {
    const s = sel.fromMask(sel.rectMask(10, 10, { x: 2, y: 3, width: 4, height: 2 }), 10, 10)!;
    const o = Array.from(sel.outline(s));
    expect(o.length / 4).toBe(4);
    expect(o).toEqual(expect.arrayContaining([2, 3, 6, 3]));
  });
});

describe('image operations', () => {
  it('Image Size resamples layers and guides; undo restores everything', () => {
    const d = doc(10, 6);
    paint(d.layers[0]!, 0, 0, 5, 6, BLUE);
    addGuide(d, 'v', 5);
    const reasons: string[] = [];
    d.events.on('changed', (e) => reasons.push(e.reason));
    ops.imageSize(d, 20, 12, 600);
    expect(reasons).toContain('size'); // the view re-fits
    expect([d.width, d.height, d.resolution]).toEqual([20, 12, 600]);
    expect(d.layers[0]!.width).toBe(20);
    expect(comp(d, 2, 2)).toEqual([0, 0, 255, 255]);
    expect(comp(d, 17, 2)).toEqual([255, 255, 255, 255]);
    expect(d.guides[0]!.position).toBe(10);
    d.history.undo();
    expect([d.width, d.height, d.resolution, d.layers[0]!.width, d.guides[0]!.position]).toEqual([10, 6, 300, 10, 5]);
  });

  it('Image Size without resample only changes the resolution', () => {
    const d = doc();
    ops.imageSize(d, 10, 6, 72, false);
    expect([d.width, d.resolution]).toEqual([10, 72]);
  });

  it('downsampling averages (a 1-px checker becomes even grey, no aliasing)', () => {
    const src = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) { const v = ((i % 8) + Math.floor(i / 8)) % 2 ? 255 : 0; src.set([v, v, v, 255], i * 4); }
    const out = ops.resampleRGBA(src, 8, 8, 2, 2);
    for (let i = 0; i < 4; i++) expect(Math.abs(out[i * 4]! - 128)).toBeLessThan(20);
  });

  it('Canvas Size anchors the image and extends the Background with the chosen colour', () => {
    const d = doc(4, 4);
    const top = addLayer(d);
    paint(top, 0, 0, 1, 1);
    ops.canvasSize(d, 8, 6, { x: 1, y: 0.5 }, BLUE);
    expect([d.width, d.height]).toEqual([8, 6]);
    expect([top.x, top.y]).toEqual([4, 1]);
    expect(comp(d, 0, 0)).toEqual([0, 0, 255, 255]); // new area
    expect(comp(d, 4, 1)).toEqual([255, 0, 0, 255]); // old top-left pixel
    expect(comp(d, 5, 2)).toEqual([255, 255, 255, 255]); // old white background
    d.history.undo();
    expect([d.width, d.height, top.x, top.y]).toEqual([4, 4, 0, 0]);
  });

  it('Canvas Size also extends an unlocked bottom "Background" (opened JPG/PNG)', () => {
    const d = doc(4, 4);
    d.layers[0]!.locked = false;
    ops.canvasSize(d, 6, 4, { x: 0, y: 0 }, WHITE);
    expect(comp(d, 5, 0)).toEqual([255, 255, 255, 255]);
  });

  it('Crop deletes pixels outside and shifts layers and guides', () => {
    const d = doc(10, 10);
    const top = addLayer(d);
    paint(top, 6, 6, 2, 2);
    addGuide(d, 'h', 7); addGuide(d, 'v', 1);
    ops.crop(d, { x: 5, y: 5, width: 5, height: 5 });
    expect([d.width, d.height]).toEqual([5, 5]);
    expect(comp(d, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(d.guides.map((g) => [g.orientation, g.position])).toEqual([['h', 2]]);
    expect(d.layers[0]!.width).toBe(5);
  });

  it('Trim finds the content by transparency or by the corner colour', () => {
    const d = doc(10, 8, 'transparent');
    paint(d.layers[0]!, 2, 3, 4, 2);
    expect(ops.trimRect(d, 'transparent')).toEqual({ x: 2, y: 3, width: 4, height: 2 });
    const w = doc(10, 8);
    paint(w.layers[0]!, 1, 1, 3, 3);
    expect(ops.trimRect(w, 'top-left')).toEqual({ x: 1, y: 1, width: 3, height: 3 });
    expect(ops.trimRect(w, 'top-left', { top: true, left: false, bottom: true, right: true })).toEqual({ x: 0, y: 1, width: 4, height: 3 });
  });

  it('rotates and flips the canvas losslessly, with layers and guides', () => {
    const d = doc(4, 2);
    const top = addLayer(d);
    paint(top, 3, 0, 1, 1); // top-right pixel
    addGuide(d, 'v', 1);
    ops.rotateCanvas(d, 'cw');
    expect([d.width, d.height]).toEqual([2, 4]);
    expect(comp(d, 1, 3)).toEqual([255, 0, 0, 255]); // top-right → bottom-right
    expect(d.guides[0]).toMatchObject({ orientation: 'h', position: 1 });
    ops.rotateCanvas(d, 'ccw');
    expect(comp(d, 3, 0)).toEqual([255, 0, 0, 255]);
    ops.rotateCanvas(d, 'flip-h');
    expect(comp(d, 0, 0)).toEqual([255, 0, 0, 255]);
    ops.rotateCanvas(d, '180');
    expect(comp(d, 3, 1)).toEqual([255, 0, 0, 255]);
    for (let i = 0; i < 4; i++) d.history.undo();
    expect(comp(d, 3, 0)).toEqual([255, 0, 0, 255]);
  });

  it('Merge Down composites with opacity into the layer below; Flatten makes a white Background', () => {
    const d = doc(4, 4, 'transparent');
    const a = d.layers[0]!;
    paint(a, 0, 0, 4, 4, BLUE);
    const b = addLayer(d);
    paint(b, 0, 0, 2, 2, RED);
    b.opacity = 0.5;
    expect(ops.mergeDown(d, b.id)).toBeNull();
    expect(d.layers).toHaveLength(1);
    expect(at(a, 0, 0)).toEqual([128, 0, 128, 255]);
    d.history.undo();
    expect(d.layers).toHaveLength(2);
    expect(at(a, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(ops.mergeDown(d, a.id)).toMatch(/no layer below/);

    const t = doc(3, 3, 'transparent');
    paint(t.layers[0]!, 0, 0, 1, 1);
    ops.flatten(t);
    expect(t.layers).toHaveLength(1);
    expect(t.layers[0]!.name).toBe('Background');
    expect(comp(t, 2, 2)).toEqual([255, 255, 255, 255]);
    expect(comp(t, 0, 0)).toEqual([255, 0, 0, 255]);
  });

  it('Merge Visible keeps hidden layers and the merged pixels', () => {
    const d = doc(4, 4, 'transparent');
    const b = addLayer(d), c = addLayer(d);
    paint(b, 0, 0, 1, 1); paint(c, 1, 1, 1, 1, BLUE);
    d.layers[0]!.visible = false;
    expect(ops.mergeVisible(d)).toBeNull();
    expect(d.layers).toHaveLength(2);
    expect(comp(d, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(comp(d, 1, 1)).toEqual([0, 0, 255, 255]);
  });
});

describe('pixel edits under a selection', () => {
  it('copy takes only the selected pixels; clear removes them; Background fills with the background colour', () => {
    const d = doc(6, 6);
    const l = addLayer(d);
    paint(l, 0, 0, 6, 6);
    ops.setSelection(d, sel.fromMask(sel.rectMask(6, 6, { x: 1, y: 1, width: 2, height: 3 }), 6, 6), 'Rectangular Marquee');
    const p = ops.copyPixels(d, l)!;
    expect([p.x, p.y, p.width, p.height]).toEqual([1, 1, 2, 3]);
    ops.clearSelected(d, l, BLUE);
    expect(at(l, 1, 1)[3]).toBe(0);
    expect(at(l, 0, 0)[3]).toBe(255);
    const bg = d.layers[0]!;
    ops.clearSelected(d, bg, BLUE);
    expect(at(bg, 2, 2)).toEqual([0, 0, 255, 255]);
    d.history.undo(); d.history.undo();
    expect(at(l, 1, 1)[3]).toBe(255);
  });

  it('fill grows an empty layer to the selection and respects Preserve Transparency', () => {
    const d = doc(8, 8, 'transparent');
    const l = d.layers[0]!;
    ops.setSelection(d, sel.fromMask(sel.rectMask(8, 8, { x: 2, y: 2, width: 3, height: 3 }), 8, 8), 'Marquee');
    ops.fillSelected(d, l, RED);
    expect(comp(d, 3, 3)).toEqual([255, 0, 0, 255]);
    expect(comp(d, 0, 0)).toEqual([0, 0, 0, 0]);
    ops.setSelection(d, null, 'Deselect');
    ops.fillSelected(d, l, BLUE, 1, true);
    expect(comp(d, 3, 3)).toEqual([0, 0, 255, 255]);
    expect(comp(d, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('Layer via Copy / via Cut, and moving selected pixels (Alt copies)', () => {
    const d = doc(8, 8);
    const l = addLayer(d);
    paint(l, 0, 0, 4, 4);
    ops.setSelection(d, sel.fromMask(sel.rectMask(8, 8, { x: 0, y: 0, width: 2, height: 2 }), 8, 8), 'Marquee');
    expect(ops.layerVia(d, false, WHITE)).toBeNull();
    expect(d.layers).toHaveLength(3);
    expect(d.layers[2]!.name).toBe('Layer 2');
    // the selection goes away so the Move tool then moves whole layers (Reselect brings it back)
    expect(d.selection).toBeNull();
    expect(d.lastSelection!.bounds).toMatchObject({ width: 2, height: 2 });
    d.history.undo();
    expect(d.selection!.bounds).toMatchObject({ width: 2, height: 2 });
    d.activeLayerId = l.id;
    expect(ops.layerVia(d, true, WHITE)).toBeNull();
    expect(at(l, 0, 0)[3]).toBe(0);
    expect(d.layers[2]!.width).toBe(2);
    d.history.undo();
    expect(at(l, 0, 0)[3]).toBe(255);

    const piece = ops.copyPixels(d, l)!;
    ops.moveSelectedPixels(d, l, piece, 5, 5, WHITE, false);
    expect(at(l, 0, 0)[3]).toBe(0);
    expect(at(l, 5, 5)).toEqual([255, 0, 0, 255]);
    expect(d.selection!.bounds).toMatchObject({ x: 5, y: 5 });
    d.history.undo();
    ops.moveSelectedPixels(d, l, piece, 5, 5, WHITE, true);
    expect(at(l, 0, 0)[3]).toBe(255);
    expect(at(l, 6, 6)).toEqual([255, 0, 0, 255]);
  });

  it('selection changes are undoable and Deselect remembers for Reselect', () => {
    const d = doc();
    const s = sel.selectAll(d.width, d.height);
    ops.setSelection(d, s, 'Select All');
    ops.setSelection(d, null, 'Deselect');
    expect(d.lastSelection).toBe(s);
    d.history.undo();
    expect(d.selection).toBe(s);
  });
});
