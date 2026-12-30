import { describe, it, expect } from 'vitest';
import { initializeCanvas, readPsd } from 'ag-psd';
import { PSDocument } from '../document/Document';
import { exportPsdBytes, psdExportIssues, buildPsd } from './psd';

// Node has no canvas: give the reader a plain ImageData factory (canvas itself is never needed here).
initializeCanvas(
  () => { throw new Error('canvas not available in tests'); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData,
);

const spec = { name: 'Doc.png', width: 4, height: 3, resolution: 300, colorMode: 'RGB' as const, bitDepth: 8 as const, background: 'white' as const };

/** Two-layer document: white locked Background + a half-opaque red "Top" layer with a transparent pixel. */
function twoLayerDoc(): PSDocument {
  const d = new PSDocument(spec);
  const top = d.createRasterLayer('Top');
  for (let i = 0; i < top.pixels.length; i += 4) { top.pixels[i] = 255; top.pixels[i + 3] = 255; }
  top.pixels[3] = 0; // pixel (0,0) fully transparent
  top.opacity = 0.5;
  top.blendMode = 'multiply';
  d.layers.push(top);
  d.guides.push({ id: 'g1', orientation: 'v', position: 2 });
  return d;
}

const roundTrip = (d: PSDocument) => readPsd(exportPsdBytes(d), { useImageData: true });

describe('PSD export', () => {
  it('writes a valid PSD signature', () => {
    const bytes = exportPsdBytes(new PSDocument(spec));
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('8BPS');
  });

  it('keeps document size and resolution', () => {
    const psd = roundTrip(twoLayerDoc());
    expect(psd.width).toBe(4);
    expect(psd.height).toBe(3);
    expect(psd.imageResources?.resolutionInfo?.horizontalResolution).toBe(300);
  });

  it('keeps every layer, in order, with name, opacity, blend mode and lock', () => {
    const layers = roundTrip(twoLayerDoc()).children!;
    expect(layers.map((l) => l.name)).toEqual(['Background', 'Top']);
    // the Background is locked the way Photoshop locks its own: position, not pixels
    expect(layers[0]!.protected).toMatchObject({ position: true, transparency: true, composite: false });
    expect(layers[0]!.protected?.all).toBeFalsy();
    expect(layers[1]!.blendMode).toBe('multiply');
    expect(layers[1]!.opacity).toBeCloseTo(0.5, 2);
  });

  it('keeps hidden layers as hidden, not dropped', () => {
    const d = twoLayerDoc();
    d.layers[1]!.visible = false;
    const layers = roundTrip(d).children!;
    expect(layers).toHaveLength(2);
    expect(layers[1]!.hidden).toBe(true);
  });

  it('keeps exact layer pixels, including transparency', () => {
    const d = twoLayerDoc();
    const top = roundTrip(d).children![1]!;
    expect(top.left ?? 0).toBe(0);
    expect(top.top ?? 0).toBe(0);
    expect(top.imageData!.width).toBe(4);
    expect(Array.from(top.imageData!.data)).toEqual(Array.from(d.layers[1]!.pixels));
  });

  it('writes the composite preview', () => {
    const d = twoLayerDoc();
    const psd = roundTrip(d);
    expect(psd.imageData!.width).toBe(4);
    expect(psd.imageData!.data.length).toBe(4 * 3 * 4);
  });

  it('keeps guides', () => {
    const g = roundTrip(twoLayerDoc()).imageResources?.gridAndGuidesInformation?.guides;
    expect(g).toEqual([expect.objectContaining({ location: 2, direction: 'vertical' })]);
  });

  it('maps every blend mode', () => {
    const modes = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
      'difference', 'exclusion', 'soft-light', 'hard-light', 'hue', 'saturation', 'color', 'luminosity'] as const;
    const d = new PSDocument(spec);
    for (const m of modes) {
      d.layers[0]!.blendMode = m;
      expect(buildPsd(d).children![0]!.blendMode).toBe(m.replace('-', ' '));
    }
  });

  it('reports no issues for an 8-bit RGB document', () => {
    expect(psdExportIssues(twoLayerDoc())).toEqual([]);
  });

  it('refuses unsupported documents instead of silently converting', () => {
    const d = new PSDocument(spec);
    d.bitDepth = 16;
    expect(psdExportIssues(d)[0]!.level).toBe('error');
    expect(() => exportPsdBytes(d)).toThrow(/16-bit/);
  });
});
