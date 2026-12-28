import { describe, it, expect } from 'vitest';
import { PSDocument, layerContentBounds, type RasterLayer } from '../document/Document';
import { translateLayer, setLayerPixels, placeImagePixels } from '../document/commands';
import {
  initialTransform, transformMatrix, apply, invert, handlePoints, cornerPoints, containsPoint, dragHandle, dragRotate,
  transformedBounds, renderTransform, isIdentity, type TransformState,
} from './transform';

const doc = (w = 20, h = 10) => new PSDocument({ name: 't', width: w, height: h, resolution: 72, colorMode: 'RGB', bitDepth: 8, background: 'transparent' });

/** A layer with an opaque red w×h block at (x, y) in document coordinates. */
function block(d: PSDocument, x: number, y: number, w: number, h: number): RasterLayer {
  const l = d.layers[0]!;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    const k = (j * l.width + i) * 4;
    l.pixels[k] = 255; l.pixels[k + 3] = 255;
  }
  return l;
}

const alphaAt = (p: { x: number; y: number; width: number; pixels: Uint8ClampedArray }, x: number, y: number) =>
  p.pixels[((y - p.y) * p.width + (x - p.x)) * 4 + 3]!;

const close = (a: { x: number; y: number }, b: { x: number; y: number }) => { expect(a.x).toBeCloseTo(b.x, 9); expect(a.y).toBeCloseTo(b.y, 9); };

describe('content bounds', () => {
  it('finds the opaque pixels and reports null for an empty layer', () => {
    const d = doc();
    expect(layerContentBounds(d.layers[0]!)).toBeNull();
    expect(layerContentBounds(block(d, 3, 2, 4, 5))).toEqual({ x: 3, y: 2, width: 4, height: 5 });
  });
});

describe('transform geometry', () => {
  const src = { x: 10, y: 20, width: 100, height: 50 };

  it('starts as the identity and maps the source onto itself', () => {
    const t = initialTransform(src);
    expect(isIdentity(t)).toBe(true);
    close(apply(transformMatrix(t), { x: 10, y: 20 }), { x: 10, y: 20 });
    expect(handlePoints(t)).toHaveLength(8);
    close(handlePoints(t)[4]!, { x: 110, y: 70 });
  });

  it('rotates 90° clockwise about the centre, and inverts exactly', () => {
    const t: TransformState = { ...initialTransform(src), rotation: 90 };
    const m = transformMatrix(t);
    close(apply(m, { x: 110, y: 45 }), { x: 60, y: 95 }); // right-middle goes to bottom-middle
    const p = { x: 33, y: 41 };
    close(apply(invert(m), apply(m, p)), p);
    expect(transformedBounds(t)).toEqual({ x: 35, y: -5, width: 50, height: 100 });
  });

  it('dragging a corner scales proportionally from the opposite corner', () => {
    const t = initialTransform(src);
    const n = dragHandle(t, 4, { x: 210, y: 70 }, { proportional: true, fromCenter: false }); // drag bottom-right 100 px right
    expect(n.sx).toBeCloseTo(2, 9); expect(n.sy).toBeCloseTo(2, 9);
    close(cornerPoints(n)[0]!, { x: 10, y: 20 }); // top-left stays
  });

  it('Shift (free) scales the axes independently; an edge handle scales one axis', () => {
    const t = initialTransform(src);
    const free = dragHandle(t, 4, { x: 210, y: 70 }, { proportional: false, fromCenter: false });
    expect(free.sx).toBeCloseTo(2, 9); expect(free.sy).toBeCloseTo(1, 9);
    const edge = dragHandle(t, 5, { x: 999, y: 95 }, { proportional: true, fromCenter: false }); // bottom-middle down 25
    expect(edge.sx).toBe(1); expect(edge.sy).toBeCloseTo(1.5, 9);
    close(cornerPoints(edge)[0]!, { x: 10, y: 20 });
  });

  it('Alt scales about the centre', () => {
    const t = initialTransform(src);
    const n = dragHandle(t, 3, { x: 160, y: 45 }, { proportional: true, fromCenter: true }); // right-middle 50 px further
    expect(n.sx).toBeCloseTo(2, 9);
    expect(n.cx).toBeCloseTo(60, 9);
  });

  it('dragging past the opposite edge flips', () => {
    const n = dragHandle(initialTransform(src), 3, { x: -40, y: 45 }, { proportional: false, fromCenter: false });
    expect(n.sx).toBeCloseTo(-0.5, 9);
  });

  it('a scaled, rotated box still drags correctly in its own frame', () => {
    const t: TransformState = { ...initialTransform(src), rotation: 90 };
    // after 90°, the right-middle handle (3) sits below the centre
    const h = handlePoints(t)[3]!;
    const n = dragHandle(t, 3, { x: h.x, y: h.y + 100 }, { proportional: false, fromCenter: false });
    expect(n.sx).toBeCloseTo(2, 9);
    close(handlePoints(n)[7]!, handlePoints(t)[7]!); // opposite handle fixed
  });

  it('rotation follows the pointer and snaps to 15° with Shift', () => {
    const t = initialTransform(src); // centre (60, 45)
    expect(dragRotate(t, { x: 160, y: 45 }, { x: 60, y: 145 }, false).rotation).toBeCloseTo(90, 9);
    expect(dragRotate(t, { x: 160, y: 45 }, { x: 160, y: 57 }, true).rotation).toBe(0);
    expect(dragRotate(t, { x: 160, y: 45 }, { x: 160, y: 75 }, true).rotation).toBe(15);
  });

  it('hit-tests inside the rotated box', () => {
    const t: TransformState = { ...initialTransform(src), rotation: 90 };
    expect(containsPoint(t, { x: 60, y: 0 })).toBe(true); // inside after rotating
    expect(containsPoint(t, { x: 100, y: 45 })).toBe(false); // was inside before
  });
});

describe('rendering a transform', () => {
  it('a whole-pixel move copies the pixels exactly', () => {
    const d = doc(), l = block(d, 2, 2, 3, 3);
    const t = { ...initialTransform(layerContentBounds(l)!), cx: 3.5 + 10, cy: 3.5 + 4 };
    const out = renderTransform(l, t);
    expect([out.x, out.y, out.width, out.height]).toEqual([12, 6, 3, 3]);
    expect(Array.from(out.pixels).filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });

  it('scaling 2× doubles the size with solid interior and no dark fringe', () => {
    const d = doc(), l = block(d, 4, 2, 4, 4);
    const t = dragHandle(initialTransform(layerContentBounds(l)!), 4, { x: 12, y: 10 }, { proportional: true, fromCenter: false });
    const out = renderTransform(l, t);
    expect([out.x, out.y, out.width, out.height]).toEqual([4, 2, 8, 8]);
    expect(alphaAt(out, 7, 5)).toBe(255);
    for (let i = 0; i < out.pixels.length; i += 4) if (out.pixels[i + 3]! > 0) expect(out.pixels[i]).toBe(255); // still pure red
  });

  it('rotating 90° turns a 6×2 bar into a 2×6 bar', () => {
    const d = doc(), l = block(d, 2, 4, 6, 2);
    const out = renderTransform(l, { ...initialTransform(layerContentBounds(l)!), rotation: 90 });
    expect([out.width, out.height]).toEqual([2, 6]);
    expect(alphaAt(out, out.x, out.y + 3)).toBeGreaterThan(200);
  });

  it('refuses results past the size limit', () => {
    const d = doc(), l = block(d, 0, 0, 10, 10);
    expect(() => renderTransform(l, { ...initialTransform(layerContentBounds(l)!), sx: 5000, sy: 5000 })).toThrow(/limit/);
  });
});

describe('layer edits through history', () => {
  it('moves a layer past the canvas edge without losing pixels, and undoes', () => {
    const d = doc(), l = block(d, 0, 0, 2, 2);
    translateLayer(d, l.id, 25, -3);
    expect([l.x, l.y]).toEqual([25, -3]);
    expect(d.history.entries().at(-1)!.label).toBe('Move');
    expect(d.sampleComposite(0, 0)).toEqual([0, 0, 0, 0]);
    translateLayer(d, l.id, -25, 3, 'Move back');
    expect(d.sampleComposite(0, 0)![3]).toBe(255); // still there
    d.history.undo(); d.history.undo();
    expect([l.x, l.y]).toEqual([0, 0]);
  });

  it('setLayerPixels swaps buffer and bounds in one undoable step', () => {
    const d = doc(), l = block(d, 1, 1, 2, 2);
    const before = l.pixels;
    setLayerPixels(d, l.id, renderTransform(l, { ...initialTransform(layerContentBounds(l)!), sx: 2, sy: 2 }), 'Free Transform');
    expect([l.width, l.height]).toEqual([4, 4]);
    d.history.undo();
    expect(l.pixels).toBe(before);
    expect([l.width, l.height]).toEqual([20, 10]);
  });

  it('placed images get a layer the size of the image, centred', () => {
    const d = doc(20, 10);
    const l = placeImagePixels(d, 'img', new Uint8ClampedArray(4 * 6 * 4).fill(255), 4, 6);
    expect([l.x, l.y, l.width, l.height]).toEqual([8, 2, 4, 6]);
  });
});
