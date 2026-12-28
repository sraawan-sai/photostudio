import { describe, it, expect } from 'vitest';
import { PSDocument } from '../document/Document';
import { addLayer } from '../document/commands';
import { setSelection } from '../document/imageOps';
import * as sel from '../document/selection';
import { PaintStroke, similarMask, paintMask, drawGradient, gradientT, sampleStops, layerOnCanvas, type BrushTip } from './paint';

const RED = { r: 255, g: 0, b: 0, a: 255 }, WHITE = { r: 255, g: 255, b: 255, a: 255 }, BLUE = { r: 0, g: 0, b: 255, a: 255 };
const doc = (w = 40, h = 20, background: 'white' | 'transparent' = 'transparent') =>
  new PSDocument({ name: 't', width: w, height: h, resolution: 72, colorMode: 'RGB', bitDepth: 8, background });
const hard = (size: number): BrushTip => ({ size, hardness: 1, roundness: 1, angle: 0, aliased: false });
const px = (d: PSDocument, x: number, y: number) => d.sampleComposite(x, y)!;
const opts = (over: object = {}) => ({ kind: 'paint' as const, color: RED, background: WHITE, opacity: 1, flow: 1, ...over });

describe('brush strokes', () => {
  it('a hard dab covers its circle and nothing past it', () => {
    const d = doc();
    const s = new PaintStroke(d, d.layers[0]!, opts());
    s.lineTo(10, 10, hard(6), 0.25);
    expect(s.commit('Brush Tool')).toBe(true);
    expect(px(d, 10, 10)).toEqual([255, 0, 0, 255]);
    expect(px(d, 9, 9)).toEqual([255, 0, 0, 255]);
    expect(px(d, 14, 10)[3]).toBe(0);
    expect(d.history.entries().at(-1)!.label).toBe('Brush Tool');
  });

  it('dabs are spaced along the path so a line has no gaps', () => {
    const d = doc();
    const s = new PaintStroke(d, d.layers[0]!, opts());
    s.lineTo(2, 10, hard(4), 0.25);
    s.lineTo(37, 10, hard(4), 0.25);
    s.commit('Brush Tool');
    for (let x = 2; x <= 37; x++) expect(px(d, x, 10)[3]).toBe(255);
  });

  it('opacity caps the stroke where it overlaps itself; flow builds up', () => {
    const d = doc();
    const s = new PaintStroke(d, d.layers[0]!, opts({ opacity: 0.5 }));
    s.lineTo(5, 10, hard(6), 0.25); s.lineTo(30, 10, hard(6), 0.25); s.lineTo(5, 10, hard(6), 0.25);
    s.commit('Brush Tool');
    expect(px(d, 15, 10)[3]).toBe(128);

    const f = doc();
    const t = new PaintStroke(f, f.layers[0]!, opts({ flow: 0.3 }));
    t.dab(10, 10, hard(6)); const one = layerOnCanvas(f, t.layer)[(10 * 40 + 10) * 4 + 3]!;
    t.dab(10, 10, hard(6)); const two = layerOnCanvas(f, t.layer)[(10 * 40 + 10) * 4 + 3]!;
    t.commit('Brush Tool');
    expect(one).toBe(77);
    expect(two).toBeGreaterThan(one);
  });

  it('soft brushes fade out; pencil is aliased', () => {
    const d = doc();
    const s = new PaintStroke(d, d.layers[0]!, opts());
    s.lineTo(20, 10, { ...hard(16), hardness: 0 }, 0.25);
    s.commit('Brush Tool');
    expect(px(d, 20, 10)[3]).toBeGreaterThan(240);
    const edge = px(d, 26, 10)[3]!;
    expect(edge).toBeGreaterThan(0); expect(edge).toBeLessThan(100);

    const p = doc();
    const t = new PaintStroke(p, p.layers[0]!, opts());
    t.lineTo(10.3, 10.6, { ...hard(5), aliased: true }, 0.1);
    t.commit('Pencil');
    const alphas = new Set<number>();
    for (let y = 5; y < 16; y++) for (let x = 5; x < 16; x++) alphas.add(px(p, x, y)[3]!);
    expect([...alphas].sort()).toEqual([0, 255]);
  });

  it('painting grows a small layer to the canvas; undo restores its bounds and pixels', () => {
    const d = doc();
    const l = d.layers[0]!;
    l.x = 0; l.y = 0; l.width = 2; l.height = 2; l.pixels = new Uint8ClampedArray(16);
    const before = l.pixels;
    const s = new PaintStroke(d, l, opts());
    s.lineTo(30, 15, hard(4), 0.25);
    s.commit('Brush Tool');
    expect([l.width, l.height]).toEqual([40, 20]);
    d.history.undo();
    expect(l.pixels).toBe(before);
    expect([l.width, l.height]).toEqual([2, 2]);
  });

  it('respects the selection', () => {
    const d = doc();
    setSelection(d, sel.fromMask(sel.rectMask(40, 20, { x: 0, y: 0, width: 20, height: 20 }), 40, 20), 'Marquee');
    const s = new PaintStroke(d, d.layers[0]!, opts());
    s.lineTo(2, 10, hard(6), 0.25); s.lineTo(38, 10, hard(6), 0.25);
    s.commit('Brush Tool');
    expect(px(d, 10, 10)[3]).toBe(255);
    expect(px(d, 30, 10)[3]).toBe(0);
  });

  it('eraser clears to transparent, or to the background colour on the Background layer', () => {
    const d = doc(40, 20, 'white');
    const l = addLayer(d);
    paintMask(d, l, new Uint8ClampedArray(800).fill(255), BLUE, 1, 'Fill');
    const e = new PaintStroke(d, l, opts({ kind: 'erase' }));
    e.lineTo(10, 10, hard(6), 0.25); e.commit('Eraser');
    expect(layerOnCanvas(d, l)[(10 * 40 + 10) * 4 + 3]).toBe(0);
    expect(px(d, 10, 10)).toEqual([255, 255, 255, 255]); // white background shows through

    const bg = d.layers[0]!;
    const b = new PaintStroke(d, bg, opts({ kind: 'erase', background: RED }));
    b.lineTo(30, 10, hard(4), 0.25); b.commit('Eraser');
    expect(layerOnCanvas(d, bg).subarray((10 * 40 + 30) * 4, (10 * 40 + 30) * 4 + 4)).toEqual(new Uint8ClampedArray([255, 0, 0, 255]));
  });

  it('clone stamp copies pixels from the source offset', () => {
    const d = doc();
    const l = d.layers[0]!;
    paintMask(d, l, sel.rectMask(40, 20, { x: 2, y: 2, width: 4, height: 4 }), BLUE, 1, 'Fill');
    const src = layerOnCanvas(d, l);
    const s = new PaintStroke(d, l, opts({ kind: 'clone', clone: { pixels: src, width: 40, height: 20, dx: -20, dy: 0 } }));
    s.lineTo(24, 4, hard(6), 0.25);
    s.commit('Clone Stamp');
    expect(px(d, 24, 4)).toEqual([0, 0, 255, 255]);
    expect(px(d, 4, 4)).toEqual([0, 0, 255, 255]); // the source is untouched
  });
});

describe('flood fill and gradients', () => {
  it('contiguous fill stops at a border; global fill does not', () => {
    const d = doc(10, 5, 'white');
    const l = d.layers[0]!;
    paintMask(d, l, sel.rectMask(10, 5, { x: 5, y: 0, width: 1, height: 5 }), BLUE, 1, 'Line');
    const src = layerOnCanvas(d, l);
    const c = similarMask(src, 10, 5, 1, 1, 10, true, false);
    expect(c[1 * 10 + 3]).toBe(255);
    expect(c[1 * 10 + 7]).toBe(0);
    const g = similarMask(src, 10, 5, 1, 1, 10, false, false);
    expect(g[1 * 10 + 7]).toBe(255);
    expect(g[1 * 10 + 5]).toBe(0);
  });

  it('tolerance includes near colours', () => {
    const src = new Uint8ClampedArray([100, 100, 100, 255, 120, 100, 100, 255, 200, 100, 100, 255]);
    const m = similarMask(src, 3, 1, 0, 0, 25, true, false);
    expect(Array.from(m)).toEqual([255, 255, 0]);
  });

  it('gradient positions for linear, reflected, radial', () => {
    const a = { x: 0, y: 0 }, b = { x: 10, y: 0 };
    expect(gradientT('linear', 5, 3, a, b)).toBeCloseTo(0.5);
    expect(gradientT('reflected', -5, 0, a, b)).toBeCloseTo(0.5);
    expect(gradientT('radial', 0, 10, a, b)).toBeCloseTo(1);
    const out = new Float32Array(4);
    sampleStops([{ pos: 0, color: { r: 0, g: 0, b: 0, a: 255 } }, { pos: 1, color: { r: 200, g: 100, b: 0, a: 255 } }], 0.5, out);
    expect(Array.from(out)).toEqual([100, 50, 0, 255]);
  });

  it('draws a black-to-white gradient across the layer', () => {
    const d = doc(101, 3);
    drawGradient(d, d.layers[0]!, 'linear', { x: 0, y: 1 }, { x: 101, y: 1 }, [{ pos: 0, color: { r: 0, g: 0, b: 0, a: 255 } }, { pos: 1, color: WHITE }], 1, false);
    expect(px(d, 0, 1)[0]).toBeLessThan(5);
    expect(Math.abs(px(d, 50, 1)[0]! - 128)).toBeLessThan(4);
    expect(px(d, 100, 1)[0]).toBeGreaterThan(250);
  });
});

