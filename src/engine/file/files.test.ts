import { describe, it, expect } from 'vitest';
import { PSDocument } from '../document/Document';
import { addLayer, addGuide } from '../document/commands';
import * as lg from '../document/layerGroups';
import * as sel from '../document/selection';
import { writePstudio, readPstudio, isPstudio } from './pstudio';
import * as fmt from './formats';

const doc = (w = 6, h = 4) => new PSDocument({ name: 'cal.png', width: w, height: h, resolution: 300, colorMode: 'RGB', bitDepth: 8, background: 'white' });

function paint(l: { pixels: Uint8ClampedArray }, seed: number) {
  for (let i = 0; i < l.pixels.length; i++) l.pixels[i] = (i * 37 + seed * 101) % 256;
}

describe('.pstudio documents', () => {
  it('round-trips layers, groups, links, guides, selection and resolution exactly', async () => {
    const d = doc();
    const a = addLayer(d, 'Photo'), b = addLayer(d, 'Ad'), c = addLayer(d, 'Logo');
    paint(a, 1); paint(b, 2); paint(c, 3);
    a.opacity = 0.6; b.visible = false; c.locked = true; c.blendMode = 'multiply';
    b.x = -3; b.y = 2; // pushed past the canvas edge: kept
    const g = lg.groupLayers(d, [a.id, b.id])!;
    lg.setGroupProps(d, g.id, { opacity: 0.5, collapsed: true });
    lg.toggleLink(d, [b.id, c.id]);
    addGuide(d, 'h', 2); addGuide(d, 'v', 3);
    d.selection = sel.fromMask(sel.rectMask(6, 4, { x: 1, y: 1, width: 3, height: 2 }), 6, 4);

    const bytes = await writePstudio(d, { app: 'test' });
    expect(isPstudio(bytes)).toBe(true);
    const { doc: back, issues } = await readPstudio(bytes, 'cal.pstudio');
    expect(issues).toEqual([]);
    expect(back!.name).toBe('cal.pstudio');
    expect([back!.width, back!.height, back!.resolution]).toEqual([6, 4, 300]);
    expect(back!.layers.map((l) => l.name)).toEqual(d.layers.map((l) => l.name));
    for (let i = 0; i < d.layers.length; i++) {
      const p = d.layers[i]!, q = back!.layers[i]!;
      expect({ ...q, pixels: Array.from(q.pixels), revision: 0 }).toEqual({ ...p, pixels: Array.from(p.pixels), revision: 0 });
    }
    expect(back!.groups).toEqual(d.groups);
    expect(back!.guides.map((x) => [x.orientation, x.position])).toEqual([['h', 2], ['v', 3]]);
    expect(Array.from(back!.selection!.mask)).toEqual(Array.from(d.selection!.mask));
    expect(back!.activeLayerId).toBe(d.activeLayerId);
    expect(Array.from(back!.composite())).toEqual(Array.from(d.composite()));
    expect(back!.dirty).toBe(false);
    expect(back!.history.canUndo).toBe(false);
  });

  it('compresses: a plain A4 page at 300 ppi is small', async () => {
    const d = new PSDocument({ name: 'a4', width: 2480, height: 3508, resolution: 300, colorMode: 'RGB', bitDepth: 8, background: 'white' });
    const bytes = await writePstudio(d);
    expect(bytes.length).toBeLessThan(200_000); // 35 MB of raw pixels
  });

  it('refuses damaged, foreign and too-new files with a reason', async () => {
    const bytes = await writePstudio(doc());
    expect((await readPstudio(new Uint8Array([1, 2, 3]))).issues[0]!.message).toMatch(/not a PhotoStudio document/);
    expect((await readPstudio(bytes.slice(0, 40))).issues[0]!.message).toMatch(/damaged/);
    const manifestEnd = 20 + new DataView(bytes.buffer).getUint32(16, true);
    const cut = bytes.slice(0, manifestEnd + 5); // inside the first layer's pixels
    expect((await readPstudio(cut)).doc).toBeNull();
    const newer = bytes.slice();
    new DataView(newer.buffer).setUint32(12, 99, true);
    expect((await readPstudio(newer)).issues[0]!.message).toMatch(/newer PhotoStudio/);
  });
});

/** A 3×2 image with a transparent pixel. */
const img = (): fmt.RGBAImage => ({
  width: 3, height: 2,
  data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 255, 200, 100, 50, 0, 255, 255, 255, 255]),
});

describe('image formats', () => {
  it('BMP: 24-bit, bottom-up, padded rows, resolution', () => {
    const b = fmt.encodeBMP(img(), 300);
    const dv = new DataView(b.buffer);
    expect(String.fromCharCode(b[0]!, b[1]!)).toBe('BM');
    expect([dv.getInt32(18, true), dv.getInt32(22, true), dv.getUint16(28, true)]).toEqual([3, 2, 24]);
    expect(dv.getInt32(38, true)).toBe(11811); // 300 dpi in pixels per metre
    // bottom row first; row is 9 bytes padded to 12; BGR order
    expect(Array.from(b.subarray(54, 54 + 3))).toEqual([30, 20, 10]);
    expect(Array.from(b.subarray(54 + 12, 54 + 15))).toEqual([0, 0, 255]);
    expect(b.length).toBe(54 + 24);
  });

  it('TIFF: write then read back, with alpha and resolution', async () => {
    const src = img();
    const back = await fmt.decodeTIFF(fmt.encodeTIFF(src, 300));
    expect([back.width, back.height, back.dpi]).toEqual([3, 2, 300]);
    expect(Array.from(back.data)).toEqual(Array.from(src.data));
    const rgb = await fmt.decodeTIFF(fmt.encodeTIFF(src, 72, false));
    expect(rgb.data[4 * 4 + 3]).toBe(255);
    expect(Array.from(rgb.data.slice(0, 3))).toEqual([255, 0, 0]);
  });

  it('TIFF: PackBits and LZW strips are read', async () => {
    // build a 4×1 grey TIFF by hand around a compressed strip
    const make = (comp: number, strip: number[]) => {
      const t = fmt.encodeTIFF({ width: 4, height: 1, data: new Uint8ClampedArray(16) }, 72, false);
      const dv = new DataView(t.buffer);
      const n = dv.getUint16(8, true);
      let stripAt = 0;
      for (let i = 0; i < n; i++) {
        const e = 10 + i * 12, tag = dv.getUint16(e, true);
        if (tag === 259) dv.setUint16(e + 8, comp, true);
        if (tag === 262) dv.setUint16(e + 8, 1, true); // grey
        if (tag === 277) dv.setUint16(e + 8, 1, true);
        if (tag === 258) dv.setUint32(e + 4, 1, true), dv.setUint16(e + 8, 8, true);
        if (tag === 273) stripAt = dv.getUint32(e + 8, true);
        if (tag === 279) dv.setUint32(e + 8, strip.length, true);
        if (tag === 338) dv.setUint16(e, 0xfffe, true); // drop ExtraSamples (unknown tag, ignored)
      }
      const out = new Uint8Array(stripAt + strip.length); out.set(t.subarray(0, stripAt)); out.set(strip, stripAt);
      return out;
    };
    // PackBits: literal run of 2 (10, 20), then 30 repeated twice
    const pb = await fmt.decodeTIFF(make(32773, [1, 10, 20, 0xff, 30]));
    expect([pb.data[0], pb.data[4], pb.data[8], pb.data[12]]).toEqual([10, 20, 30, 30]);
    // LZW (9-bit codes, MSB first): clear(256) 7 7 258("77") eoi(257)
    const codes = [256, 7, 7, 258, 257];
    let bits = '';
    for (const c of codes) bits += c.toString(2).padStart(9, '0');
    while (bits.length % 8) bits += '0';
    const lzw = bits.match(/.{8}/g)!.map((x) => parseInt(x, 2));
    const lz = await fmt.decodeTIFF(make(5, lzw));
    expect([lz.data[0], lz.data[4], lz.data[8], lz.data[12]]).toEqual([7, 7, 7, 7]);
  });

  it('GIF: decodes back to the same colours, with transparency', () => {
    const src = img();
    const g = fmt.encodeGIF(src);
    expect(String.fromCharCode(...g.subarray(0, 6))).toBe('GIF89a');
    const back = decodeGifForTest(g);
    expect([back.width, back.height]).toEqual([3, 2]);
    for (const i of [0, 1, 2, 3, 5]) expect(Array.from(back.data.slice(i * 4, i * 4 + 4))).toEqual(Array.from(src.data.slice(i * 4, i * 4 + 4)));
    expect(back.data[4 * 4 + 3]).toBe(0);
  });

  it('GIF: a photo with many colours is reduced to 256 and stays close', () => {
    const w = 64, h = 64, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; data[i] = x * 4; data[i + 1] = y * 4; data[i + 2] = (x + y) * 2; data[i + 3] = 255; }
    const back = decodeGifForTest(fmt.encodeGIF({ width: w, height: h, data }));
    let err = 0;
    for (let i = 0; i < data.length; i += 4) err += Math.abs(back.data[i]! - data[i]!) + Math.abs(back.data[i + 1]! - data[i + 1]!) + Math.abs(back.data[i + 2]! - data[i + 2]!);
    expect(err / (w * h * 3)).toBeLessThan(6);
  });

  it('SVG and PDF are at the physical size of the document', async () => {
    const svg = new TextDecoder().decode(fmt.svgWithPng(new Uint8Array([1, 2, 3]), 2480, 3508, 300));
    expect(svg).toContain('width="209.973mm"');
    expect(svg).toContain('viewBox="0 0 2480 3508"');
    const pdf = new TextDecoder('latin1').decode(await fmt.pdfOfImage(img(), 72, 'x'));
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toMatch(/MediaBox \[0 0 3 2\]/);
  });

  it('JPEG resolution is written into the JFIF header', () => {
    const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    const out = fmt.setJpegDpi(jfif, 300);
    expect([out[13], (out[14]! << 8) | out[15]!, (out[16]! << 8) | out[17]!]).toEqual([1, 300, 300]);
    expect(fmt.setJpegDpi(new Uint8Array([1, 2, 3]), 300)).toEqual(new Uint8Array([1, 2, 3]));
  });
});

/** Minimal GIF decoder for the tests (single frame, global palette). */
function decodeGifForTest(g: Uint8Array) {
  const w = g[6]! | (g[7]! << 8), h = g[8]! | (g[9]! << 8);
  const pal = g.subarray(13, 13 + 768);
  let p = 13 + 768, tIndex = -1;
  if (g[p] === 0x21 && g[p + 1] === 0xf9) { if (g[p + 3]! & 1) tIndex = g[p + 6]!; p += 8; }
  p += 10; // image descriptor
  const min = g[p++]!;
  const bytes: number[] = [];
  while (g[p]) { const n = g[p++]!; for (let k = 0; k < n; k++) bytes.push(g[p++]!); }
  const clear = 1 << min, eoi = clear + 1;
  let size = min + 1, bitPos = 0;
  const read = () => { let v = 0; for (let k = 0; k < size; k++) { v |= ((bytes[bitPos >> 3]! >> (bitPos & 7)) & 1) << k; bitPos++; } return v; };
  let dict: number[][] = [];
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = []; size = min + 1; };
  reset();
  const out: number[] = [];
  let prev: number[] | null = null;
  for (;;) {
    const code = read();
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    const entry: number[] = code < dict.length ? dict[code]! : [...prev!, prev![0]!];
    out.push(...entry);
    if (prev) dict.push([...prev, entry[0]!]);
    prev = entry;
    if (dict.length === 1 << size && size < 12) size++;
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const k = out[i]!;
    if (k === tIndex) continue;
    data[i * 4] = pal[k * 3]!; data[i * 4 + 1] = pal[k * 3 + 1]!; data[i * 4 + 2] = pal[k * 3 + 2]!; data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

describe('format detection', () => {
  it('recognises TIFF and .pstudio from the first 8 bytes alone', async () => {
    expect(fmt.isTIFF(fmt.encodeTIFF(img()).subarray(0, 8))).toBe(true);
    expect(isPstudio((await writePstudio(doc(), { preview: false })).subarray(0, 8))).toBe(true);
    expect(fmt.isTIFF(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe(false);
  });
});

describe('print layout files', () => {
  it('round-trip the layout and the original picture bytes; documents are told apart', async () => {
    const { writeLayoutFile, readLayoutFile, pstudioKind } = await import('./layoutFile');
    const { createA4Layout } = await import('../print/layout');
    const l = createA4Layout();
    l.frames[0] = { ...l.frames[0]!, image: { imageId: 'a', name: 'jan.png', pxW: 2, pxH: 1 }, mode: 'fit', hAlign: 'left' };
    const bytes = writeLayoutFile(l, [{ imageId: 'a', name: 'jan.png', type: 'image/png', data: new Uint8Array([9, 8, 7]) }, { imageId: 'unused', name: 'x', type: '', data: new Uint8Array(1000) }]);
    expect(pstudioKind(bytes)).toBe('print-layout');
    expect(pstudioKind(await writePstudio(doc(), { preview: false }))).toBe('document');
    expect(bytes.length).toBeLessThan(2000); // the unused picture is not stored
    const back = readLayoutFile(bytes);
    expect(back.layout).toEqual(JSON.parse(JSON.stringify(l)));
    expect(back.images).toEqual([{ imageId: 'a', name: 'jan.png', type: 'image/png', data: new Uint8Array([9, 8, 7]) }]);
    expect((await readPstudio(bytes)).doc).toBeNull();
  });
});
