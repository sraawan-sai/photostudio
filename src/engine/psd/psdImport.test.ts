import { describe, it, expect } from 'vitest';
import { initializeCanvas, writePsdUint8Array, type Psd, type Layer } from 'ag-psd';
import { PSDocument } from '../document/Document';
import { exportPsdBytes } from './psd';
import { importPsd } from './psdImport';

// Node has no canvas: give ag-psd a plain ImageData factory (canvas itself is never needed here).
initializeCanvas(
  () => { throw new Error('canvas not available in tests'); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData,
);

const W = 4, H = 3;

/** Solid RGBA image. */
function solid(w: number, h: number, r: number, g: number, b: number, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }
  return { width: w, height: h, data };
}

function psdBytes(children: Layer[], extra: Partial<Psd> = {}): Uint8Array {
  return writePsdUint8Array(
    { width: W, height: H, children, imageData: solid(W, H, 255, 255, 255), ...extra },
    { noBackground: true, trimImageData: false },
  );
}

/** Pixel of a layer at document coordinates (transparent outside the layer's bounds). */
const px = (d: PSDocument, layer: number, x: number, y: number) => {
  const l = d.layers[layer]!, lx = x - l.x, ly = y - l.y;
  if (lx < 0 || ly < 0 || lx >= l.width || ly >= l.height) return [0, 0, 0, 0];
  const i = (ly * l.width + lx) * 4, p = l.pixels;
  return [p[i], p[i + 1], p[i + 2], p[i + 3]];
};

describe('PSD import', () => {
  it('round-trips a document exported by PhotoStudio with no changes reported', () => {
    const src = new PSDocument({ name: 'a', width: W, height: H, resolution: 300, colorMode: 'RGB', bitDepth: 8, background: 'white' });
    const top = src.createRasterLayer('Top');
    top.pixels.set(solid(W, H, 10, 20, 30, 128).data);
    top.opacity = 0.4;
    top.visible = false;
    src.layers.push(top);
    src.guides.push({ id: 'g', orientation: 'h', position: 1 });

    const { doc, issues } = importPsd(exportPsdBytes(src), 'a.psd');
    expect(issues).toEqual([]);
    expect(doc!.width).toBe(W);
    expect(doc!.resolution).toBe(300);
    expect(doc!.layers.map((l) => l.name)).toEqual(['Background', 'Top']);
    expect(doc!.layers[0]!.locked).toBe(false); // the Background opens editable
    expect(doc!.layers[1]!.opacity).toBeCloseTo(0.4, 2);
    expect(doc!.layers[1]!.visible).toBe(false);
    expect(Array.from(doc!.layers[1]!.pixels)).toEqual(Array.from(top.pixels));
    expect(doc!.guides).toEqual([expect.objectContaining({ orientation: 'h', position: 1 })]);
    expect(doc!.activeLayerId).toBe(doc!.layers[1]!.id);
    expect(doc!.dirty).toBe(false);
    expect(doc!.history.canUndo).toBeFalsy();
  });

  it('the Background is never written with Lock All, so it stays editable in Photoshop', async () => {
    const { readPsd } = await import('ag-psd');
    const src = new PSDocument({ name: 'a', width: W, height: H, resolution: 300, colorMode: 'RGB', bitDepth: 8, background: 'white' });
    const pic = src.createRasterLayer('Picture');
    pic.locked = true; // a layer the user locked keeps its full lock
    src.layers.push(pic);
    const psd = readPsd(exportPsdBytes(src), { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true });
    expect(psd.children![0]!.protected).toEqual({ transparency: true, composite: false, position: true });
    expect(psd.children![1]!.protected?.all).toBe(true);
    const { doc } = importPsd(exportPsdBytes(src), 'a.psd');
    expect(doc!.layers.map((l) => l.locked)).toEqual([false, true]);
  });

  it('opens files saved by 0.7.0 and older (Background with Lock All) with the Background unlocked', () => {
    const bytes = psdBytes([
      { name: 'Background', imageData: solid(W, H, 255, 255, 255), top: 0, left: 0, right: W, bottom: H, protected: { all: true } },
      { name: 'Ad', imageData: solid(W, H, 1, 2, 3), top: 0, left: 0, right: W, bottom: H },
    ]);
    const { doc } = importPsd(bytes, 'old.psd');
    expect(doc!.layers.map((l) => [l.name, l.locked])).toEqual([['Background', false], ['Ad', false]]);
  });

  it('keeps layer bounds, including content past the canvas edge', () => {
    const { doc } = importPsd(psdBytes([
      { name: 'Dot', left: 3, top: 2, right: 5, bottom: 4, imageData: solid(2, 2, 255, 0, 0) },
    ]), 'b.psd');
    const l = doc!.layers[0]!;
    expect([l.x, l.y, l.width, l.height]).toEqual([3, 2, 2, 2]);
    expect(px(doc!, 0, 3, 2)).toEqual([255, 0, 0, 255]);
    expect(px(doc!, 0, 4, 3)).toEqual([255, 0, 0, 255]); // outside the 4×3 canvas, still there
    expect(px(doc!, 0, 0, 0)).toEqual([0, 0, 0, 0]);
    // the composite shows only what is on the canvas
    const c = doc!.composite(), i = (2 * W + 3) * 4;
    expect(Array.from(c.subarray(i, i + 4))).toEqual([255, 0, 0, 255]);
  });

  it('keeps groups: name, visibility, opacity, nesting, open/closed', () => {
    const { doc, issues } = importPsd(psdBytes([
      { name: 'Base', imageData: solid(W, H, 0, 0, 255), left: 0, top: 0, right: W, bottom: H },
      {
        name: 'Group', opacity: 0.5, hidden: true, children: [
          { name: 'Inner', opacity: 0.5, imageData: solid(W, H, 0, 255, 0), left: 0, top: 0, right: W, bottom: H },
        ],
      },
    ]), 'c.psd');
    expect(doc!.layers.map((l) => l.name)).toEqual(['Base', 'Inner']);
    const inner = doc!.layers[1]!, g = doc!.getGroup(inner.groupId)!;
    expect(g.name).toBe('Group');
    expect(g.opacity).toBeCloseTo(0.5, 2);
    expect(g.visible).toBe(false);
    expect(inner.opacity).toBeCloseTo(0.5, 2);
    expect(inner.visible).toBe(true);
    expect(doc!.isLayerShown(inner)).toBe(false);
    expect(issues.some((i) => i.message.includes('ungrouped'))).toBe(false);
  });

  it('groups, nesting and links survive a save and reopen', async () => {
    const d = new PSDocument({ name: 'g', width: W, height: H, resolution: 72, colorMode: 'RGB', bitDepth: 8, background: 'white' });
    const { addLayer } = await import('../document/commands');
    const lg = await import('../document/layerGroups');
    const a = addLayer(d, 'A'), b = addLayer(d, 'B'), c = addLayer(d, 'C');
    a.pixels.fill(200); b.pixels.fill(100);
    const inner = lg.groupLayers(d, [a.id, b.id])!;
    const outer = lg.groupLayers(d, [a.id, b.id, c.id])!;
    lg.setGroupProps(d, outer.id, { opacity: 0.4, collapsed: true });
    lg.toggleLink(d, [a.id, c.id]);
    const back = importPsd(exportPsdBytes(d), 'g.psd').doc!;
    expect(back.layers.map((l) => l.name)).toEqual(['Background', 'A', 'B', 'C']);
    const [, ba, bb, bc] = back.layers;
    const bInner = back.getGroup(ba!.groupId)!, bOuter = back.getGroup(bInner.parentId)!;
    expect([bInner.name, bOuter.name]).toEqual([inner.name, outer.name]);
    expect(bb!.groupId).toBe(bInner.id);
    expect(bc!.groupId).toBe(bOuter.id);
    expect(bOuter.opacity).toBeCloseTo(0.4, 2);
    expect(bOuter.collapsed).toBe(true);
    expect(ba!.linkId).toBeDefined();
    expect(ba!.linkId).toBe(bc!.linkId);
    expect(bb!.linkId).toBeUndefined();
    expect(Array.from(back.composite())).toEqual(Array.from(d.composite()));
  });

  it('applies layer masks to alpha and says so', () => {
    const mask = solid(W, H, 0, 0, 0); // black = fully hidden
    for (let x = 0; x < W; x++) { const i = x * 4; mask.data[i] = mask.data[i + 1] = mask.data[i + 2] = 255; } // row 0 visible
    const { doc, issues } = importPsd(psdBytes([
      { name: 'Masked', imageData: solid(W, H, 255, 0, 0), left: 0, top: 0, right: W, bottom: H,
        mask: { left: 0, top: 0, right: W, bottom: H, defaultColor: 0, imageData: mask } },
    ]), 'd.psd');
    expect(px(doc!, 0, 1, 0)[3]).toBe(255);
    expect(px(doc!, 0, 1, 2)[3]).toBe(0);
    expect(issues.some((i) => i.message.includes('Layer mask on "Masked"'))).toBe(true);
  });

  it('reports adjustment layers instead of silently dropping them', () => {
    const { doc, issues } = importPsd(psdBytes([
      { name: 'Base', imageData: solid(W, H, 1, 2, 3), left: 0, top: 0, right: W, bottom: H },
      { name: 'Bright', adjustment: { type: 'brightness/contrast', brightness: 10, contrast: 0 } },
    ]), 'e.psd');
    expect(doc!.layers.map((l) => l.name)).toEqual(['Base']);
    expect(issues).toEqual([expect.objectContaining({ level: 'warning', message: expect.stringContaining('Adjustment layer "Bright"') })]);
  });

  it('maps blend modes and falls back to Normal with a warning for unsupported ones', () => {
    const { doc, issues } = importPsd(psdBytes([
      { name: 'S', blendMode: 'screen', imageData: solid(W, H, 1, 1, 1), left: 0, top: 0, right: W, bottom: H },
      { name: 'L', blendMode: 'linear burn', imageData: solid(W, H, 1, 1, 1), left: 0, top: 0, right: W, bottom: H },
    ]), 'f.psd');
    expect(doc!.layers.map((l) => l.blendMode)).toEqual(['screen', 'normal']);
    expect(issues.some((i) => i.message.includes('"linear burn"'))).toBe(true);
    expect(issues.some((i) => i.message.includes('display as Normal'))).toBe(true);
  });

  it('opens a flat PSD (no layers) from its composite', () => {
    const bytes = writePsdUint8Array({ width: W, height: H, imageData: solid(W, H, 9, 8, 7) });
    const { doc } = importPsd(bytes, 'flat.psd');
    expect(doc!.layers.map((l) => l.name)).toEqual(['Background']);
    expect(px(doc!, 0, 2, 2)).toEqual([9, 8, 7, 255]);
  });

  it('refuses files it cannot read', () => {
    const { doc, issues } = importPsd(new Uint8Array([1, 2, 3, 4]), 'junk.psd');
    expect(doc).toBeNull();
    expect(issues[0]!.level).toBe('error');
  });
});

describe('A4 print layout PSD', () => {
  it('the Paper layer is not Lock All and every picture is editable', async () => {
    const { readPsd } = await import('ag-psd');
    const src = new PSDocument({ name: 'a4', width: W, height: H, resolution: 300, colorMode: 'RGB', bitDepth: 8, background: 'white' });
    src.layers[0]!.name = 'Paper';
    src.layers.push(src.createRasterLayer('Image 1'));
    const psd = readPsd(exportPsdBytes(src), { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true });
    expect(psd.children!.map((c) => !!c.protected?.all)).toEqual([false, false]);
    expect(importPsd(exportPsdBytes(src), 'a4.psd').doc!.layers.map((l) => l.locked)).toEqual([false, false]);
  });
});
