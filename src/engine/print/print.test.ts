/**
 * Phase 1 acceptance: A4 image arrangement geometry, rasterisation and export formats.
 */
import { describe, it, expect } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  createA4Layout, frameRects, framePxBoxes, pageSizeMm, pageSizePx, imageRectInFrame, visibleRect, setImageSizeMm,
  alignImage, panImage, zoomImage, setMode, effectivePpi, validateLayout, contentRect, PT_PER_MM, layoutGuidesPx, type PrintLayout, type Frame,
} from './layout';
import { buildPdf } from './pdf';
import { setPngDpi, readPngDpi, crc32 } from './png';

const withImage = (f: Frame, pxW: number, pxH: number): Frame => ({ ...f, image: { imageId: 'x', name: 'x.png', pxW, pxH } });
const layout = (patch: Partial<PrintLayout> = {}): PrintLayout => ({ ...createA4Layout(), ...patch });

describe('A4 page sizes', () => {
  it('portrait is 210 × 297 mm and landscape 297 × 210 mm', () => {
    expect(pageSizeMm(layout())).toEqual({ w: 210, h: 297 });
    expect(pageSizeMm(layout({ orientation: 'landscape' }))).toEqual({ w: 297, h: 210 });
  });
  it('is 2480 × 3508 px at 300 DPI', () => {
    expect(pageSizePx(layout())).toEqual({ w: 2480, h: 3508 });
    expect(pageSizePx(layout({ orientation: 'landscape' }))).toEqual({ w: 3508, h: 2480 });
  });
  it('defaults: no margins, zero gap, exact 50/50, 300 DPI', () => {
    const l = layout();
    expect(l.margins).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(l.gap).toBe(0);
    expect(l.ratio).toBe(0.5);
    expect(l.dpi).toBe(300);
  });
});

describe('two equal halves', () => {
  it('A4 portrait, horizontal sections: each exactly 210 × 148.5 mm, touching edge-to-edge', () => {
    const [a, b] = frameRects(layout({ split: 'horizontal' }));
    expect(a).toEqual({ x: 0, y: 0, w: 210, h: 148.5 });
    expect(b).toEqual({ x: 0, y: 148.5, w: 210, h: 148.5 });
    expect(a.y + a.h).toBe(b.y); // no gap, no overlap
    expect(b.y + b.h).toBe(297);
  });
  it('A4 portrait, vertical halves: each 105 × 297 mm', () => {
    const [a, b] = frameRects(layout({ split: 'vertical' }));
    expect(a).toEqual({ x: 0, y: 0, w: 105, h: 297 });
    expect(b).toEqual({ x: 105, y: 0, w: 105, h: 297 });
  });
  it('A4 landscape, vertical halves: each 148.5 × 210 mm', () => {
    const [a, b] = frameRects(layout({ orientation: 'landscape', split: 'vertical' }));
    expect(a).toEqual({ x: 0, y: 0, w: 148.5, h: 210 });
    expect(b).toEqual({ x: 148.5, y: 0, w: 148.5, h: 210 });
  });
  it('A4 landscape, horizontal sections: each 297 × 105 mm', () => {
    const [a, b] = frameRects(layout({ orientation: 'landscape', split: 'horizontal' }));
    expect(a).toEqual({ x: 0, y: 0, w: 297, h: 105 });
    expect(b).toEqual({ x: 0, y: 105, w: 297, h: 105 });
  });
});

describe('custom margins (8.55 mm)', () => {
  const m = { top: 8.55, right: 8.55, bottom: 8.55, left: 8.55 };
  it('portrait horizontal halves are 192.9 × 139.95 mm and still touch', () => {
    const l = layout({ margins: m });
    const [a, b] = frameRects(l);
    expect(a.x).toBe(8.55); expect(a.y).toBe(8.55);
    expect(a.w).toBeCloseTo(192.9, 10); expect(a.h).toBeCloseTo(139.95, 10);
    expect(b.h).toBeCloseTo(139.95, 10);
    expect(a.y + a.h).toBeCloseTo(b.y, 12);
    expect(b.y + b.h).toBeCloseTo(297 - 8.55, 10);
    expect(validateLayout(l)).toEqual([]);
  });
  it('rejects margins that leave no printable area', () => {
    expect(validateLayout(layout({ margins: { top: 150, right: 0, bottom: 150, left: 0 } }))).not.toEqual([]);
    expect(validateLayout(layout({ margins: { top: -1, right: 0, bottom: 0, left: 0 } }))).not.toEqual([]);
  });
  it('content rect honours asymmetric margins', () => {
    expect(contentRect(layout({ margins: { top: 5, right: 10, bottom: 15, left: 20 } }))).toEqual({ x: 20, y: 5, w: 180, h: 277 });
  });
});

describe('rasterisation has no gap or overlap', () => {
  const dpis = [72, 96, 150, 300, 600];
  const cases: Partial<PrintLayout>[] = [
    {}, { split: 'vertical' }, { orientation: 'landscape' }, { orientation: 'landscape', split: 'vertical' },
    { margins: { top: 8.55, right: 8.55, bottom: 8.55, left: 8.55 } },
    { margins: { top: 8.55, right: 8.55, bottom: 8.55, left: 8.55 }, split: 'vertical' },
    { ratio: 0.37 },
  ];
  for (const c of cases) for (const dpi of dpis) {
    it(`${JSON.stringify(c)} @ ${dpi} dpi`, () => {
      const l = layout(c);
      const [a, b] = framePxBoxes(l, dpi);
      if (l.split === 'horizontal') { expect(a.y1).toBe(b.y0); expect(a.x0).toBe(b.x0); expect(a.x1).toBe(b.x1); }
      else { expect(a.x1).toBe(b.x0); expect(a.y0).toBe(b.y0); expect(a.y1).toBe(b.y1); }
      const page = pageSizePx(l, dpi);
      if (l.margins.top === 0) {
        // no margins: the two frames cover the page exactly
        const area = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0);
        expect(area).toBe(page.w * page.h);
      }
    });
  }
  it('portrait halves at 300 DPI split at row 1754 of 3508', () => {
    const [a, b] = framePxBoxes(layout());
    expect(a).toEqual({ x0: 0, y0: 0, x1: 2480, y1: 1754 });
    expect(b).toEqual({ x0: 0, y0: 1754, x1: 2480, y1: 3508 });
  });
});

describe('fit / fill / crop', () => {
  const [frameA] = frameRects(layout()); // 210 × 148.5
  it('fit preserves aspect ratio and stays inside the frame', () => {
    const f = { ...withImage(createA4Layout().frames[0], 1000, 1000), mode: 'fit' as const };
    const r = imageRectInFrame(f, frameA)!;
    expect(r.w / r.h).toBeCloseTo(1, 12);
    expect(r.h).toBeCloseTo(148.5); expect(r.x).toBeCloseTo((210 - 148.5) / 2);
    expect(visibleRect(r, frameA)).toEqual(r);
  });
  it('fill preserves aspect ratio and covers the frame completely', () => {
    const f = { ...withImage(createA4Layout().frames[0], 3000, 4000), mode: 'fill' as const };
    const r = imageRectInFrame(f, frameA)!;
    expect(r.w / r.h).toBeCloseTo(0.75, 12);
    expect(r.w).toBeCloseTo(210);
    const v = visibleRect(r, frameA);
    expect(v.w).toBeCloseTo(210); expect(v.h).toBeCloseTo(148.5);
  });
  it('an image with the frame aspect fills exactly with no crop', () => {
    const f = { ...withImage(createA4Layout().frames[0], 2480, 1754), mode: 'fill' as const };
    const r = imageRectInFrame(f, frameA)!;
    expect(r.x).toBeCloseTo(0, 1); expect(r.w).toBeCloseTo(210, 1);
  });
  it('exact width/height in mm keeps aspect and centre', () => {
    const base = { ...withImage(createA4Layout().frames[0], 2000, 1000), mode: 'fit' as const };
    const before = imageRectInFrame(base, frameA)!;
    const f = setImageSizeMm(base, frameA, 'w', 100);
    const r = imageRectInFrame(f, frameA)!;
    expect(f.mode).toBe('crop');
    expect(r.w).toBe(100); expect(r.h).toBe(50);
    expect(r.x + r.w / 2).toBeCloseTo(before.x + before.w / 2, 10);
    const g = setImageSizeMm(f, frameA, 'h', 80);
    expect(imageRectInFrame(g, frameA)!.w).toBeCloseTo(160, 10);
  });
  it('align left/right/top/bottom/center in crop mode', () => {
    let f = setImageSizeMm({ ...withImage(createA4Layout().frames[0], 1000, 500), mode: 'fit' as const }, frameA, 'w', 100);
    f = alignImage(f, frameA, 'right', 'bottom');
    let r = imageRectInFrame(f, frameA)!;
    expect(r.x + r.w).toBeCloseTo(210, 10); expect(r.y + r.h).toBeCloseTo(148.5, 10);
    f = alignImage(f, frameA, 'center', 'middle');
    r = imageRectInFrame(f, frameA)!;
    expect(r.x).toBeCloseTo(55, 10); expect(r.y).toBeCloseTo((148.5 - 50) / 2, 10);
  });
  it('pan and zoom switch to crop and keep aspect', () => {
    const f0 = { ...withImage(createA4Layout().frames[0], 1600, 900), mode: 'fill' as const };
    const f1 = panImage(f0, frameA, 5, -3);
    const r0 = imageRectInFrame(f0, frameA)!, r1 = imageRectInFrame(f1, frameA)!;
    expect(r1.x - r0.x).toBeCloseTo(5); expect(r1.y - r0.y).toBeCloseTo(-3);
    const f2 = zoomImage(f1, frameA, 2, 0, 0);
    const r2 = imageRectInFrame(f2, frameA)!;
    expect(r2.w / r2.h).toBeCloseTo(1600 / 900, 10);
    expect(setMode(f2, frameA, 'fit').crop).toBeNull();
  });
  it('reports effective print resolution', () => {
    const f = { ...withImage(createA4Layout().frames[0], 2480, 1754), mode: 'fill' as const };
    expect(effectivePpi(f, frameA)!).toBeCloseTo(300, 0);
  });
});

describe('PDF export', () => {
  const deflate = async (d: Uint8Array) => new Uint8Array(deflateSync(d));
  it('writes an A4 page with images at exact point positions', async () => {
    const l = layout();
    const [a, b] = frameRects(l);
    const [pa, pb] = framePxBoxes(l, 10); // tiny rasters keep the test fast
    const img = (box: typeof pa, v: number) => ({ width: box.x1 - box.x0, height: box.y1 - box.y0, channels: 3 as const, pixels: new Uint8Array((box.x1 - box.x0) * (box.y1 - box.y0) * 3).fill(v) });
    const pdf = await buildPdf([{ widthMm: 210, heightMm: 297, images: [{ rectMm: a, ...img(pa, 10) }, { rectMm: b, ...img(pb, 200) }] }], deflate);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 595.2756 841.8898]');
    // top half: origin at y = 148.5 mm from bottom (= 420.9449 pt), bottom half at y = 0
    expect(text).toContain('q 595.2756 0 0 420.9449 0 420.9449 cm /Im0 Do Q');
    expect(text).toContain('q 595.2756 0 0 420.9449 0 0 cm /Im1 Do Q');
    expect(148.5 * PT_PER_MM).toBeCloseTo(420.9449, 4);
    // xref offsets point at the objects
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const offs = [...text.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    // image data round-trips
    const m = /\/Width (\d+) \/Height (\d+)[^]*?\/Length (\d+) >>\nstream\n/.exec(text)!;
    const start = m.index + m[0].length;
    const raw = inflateSync(pdf.subarray(start, start + Number(m[3])));
    expect(raw.length).toBe(Number(m[1]) * Number(m[2]) * 3);
    expect(raw[0]).toBe(10);
  });
});

describe('PNG DPI', () => {
  it('crc32 matches the PNG spec reference value', () => {
    expect(crc32(new TextEncoder().encode('IEND'))).toBe(0xae426082);
  });
  it('inserts a pHYs chunk with the requested DPI', () => {
    // minimal 1×1 PNG
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const png = Uint8Array.from(Buffer.from(b64, 'base64'));
    const out = setPngDpi(png, 300);
    expect(readPngDpi(out)).toBe(300);
    expect(readPngDpi(setPngDpi(out, 600))).toBe(600);
    expect(setPngDpi(out, 600).length).toBe(out.length);
  });
});

describe('layout guides for layered export', () => {
  it('A4 portrait top/bottom, no margins: one horizontal guide at the split (1754 px)', () => {
    expect(layoutGuidesPx(layout())).toEqual([{ orientation: 'h', position: 1754 }]);
  });
  it('A4 landscape left/right: one vertical guide at the split', () => {
    expect(layoutGuidesPx(layout({ orientation: 'landscape', split: 'vertical' }))).toEqual([{ orientation: 'v', position: 1754 }]);
  });
  it('adds content-edge guides for margins and both split edges for a gap', () => {
    const m = 8.55;
    const g = layoutGuidesPx(layout({ margins: { top: m, right: m, bottom: m, left: m }, gap: 5 }));
    const [a, b] = framePxBoxes(layout({ margins: { top: m, right: m, bottom: m, left: m }, gap: 5 }));
    expect(g).toEqual([
      { orientation: 'h', position: a.y0 }, { orientation: 'h', position: a.y1 },
      { orientation: 'h', position: b.y0 }, { orientation: 'h', position: b.y1 },
      { orientation: 'v', position: a.x0 }, { orientation: 'v', position: a.x1 },
    ]);
    expect(a.y0).toBe(101); // 8.55 mm at 300 DPI
  });
});
