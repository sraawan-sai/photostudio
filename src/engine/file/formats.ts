/**
 * Image file encoders and decoders that browsers don't provide (Phase 9): BMP, TIFF and GIF
 * writers, a TIFF reader, SVG and PDF wrappers, and resolution (DPI) stamps for JPEG.
 * PNG, JPEG and WebP pixels are encoded by the platform (canvas) in the UI layer.
 *
 * All functions take straight (non-premultiplied) RGBA, width × height × 4 bytes.
 */
import { buildPdf, streamDeflate } from '../print/pdf';
import { inflate } from './pstudio';

export interface RGBAImage { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

/** Lay the image over a solid colour (for formats without transparency). */
export function flattenOnto(img: RGBAImage, bg: { r: number; g: number; b: number }): Uint8ClampedArray {
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  const d = img.data;
  for (let i = 0; i < out.length; i += 4) {
    const a = d[i + 3]! / 255;
    out[i] = d[i]! * a + bg.r * (1 - a);
    out[i + 1] = d[i + 1]! * a + bg.g * (1 - a);
    out[i + 2] = d[i + 2]! * a + bg.b * (1 - a);
    out[i + 3] = 255;
  }
  return out;
}

export function hasTransparency(img: RGBAImage): boolean {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! < 255) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------
// BMP: 24-bit, bottom-up rows padded to 4 bytes, with the resolution in pixels per metre

export function encodeBMP(img: RGBAImage, dpi = 72): Uint8Array {
  const { width: w, height: h, data } = img;
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h;
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  dv.setUint32(2, size, true); dv.setUint32(10, 54, true);
  dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, h, true);
  dv.setUint16(26, 1, true); dv.setUint16(28, 24, true); dv.setUint32(30, 0, true); dv.setUint32(34, row * h, true);
  const ppm = Math.round(dpi / 0.0254);
  dv.setInt32(38, ppm, true); dv.setInt32(42, ppm, true);
  for (let y = 0; y < h; y++) {
    const o = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, t = o + x * 3;
      out[t] = data[s + 2]!; out[t + 1] = data[s + 1]!; out[t + 2] = data[s]!;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// TIFF writer: baseline, little-endian, one strip, RGB or RGBA (unassociated alpha), uncompressed

export function encodeTIFF(img: RGBAImage, dpi = 72, alpha = true): Uint8Array {
  const { width: w, height: h, data } = img;
  const spp = alpha ? 4 : 3, pixelBytes = w * h * spp;
  const tags: [number, number, number, number | number[]][] = []; // tag, type, count, value(s)
  const SHORT = 3, LONG = 4, RATIONAL = 5;
  // extra data placed after the IFD: bits-per-sample list and two rationals
  const nTags = alpha ? 14 : 13;
  const ifdAt = 8, ifdSize = 2 + nTags * 12 + 4;
  let extra = ifdAt + ifdSize;
  const bpsAt = extra; extra += spp * 2;
  const xresAt = extra; extra += 8;
  const yresAt = extra; extra += 8;
  const pixAt = extra + (extra % 2);
  tags.push([256, LONG, 1, w], [257, LONG, 1, h], [258, SHORT, spp, bpsAt], [259, SHORT, 1, 1], [262, SHORT, 1, 2],
    [273, LONG, 1, pixAt], [277, SHORT, 1, spp], [278, LONG, 1, h], [279, LONG, 1, pixelBytes],
    [282, RATIONAL, 1, xresAt], [283, RATIONAL, 1, yresAt], [284, SHORT, 1, 1], [296, SHORT, 1, 2]);
  if (alpha) tags.push([338, SHORT, 1, 2]);
  const out = new Uint8Array(pixAt + pixelBytes), dv = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifdAt, true);
  dv.setUint16(ifdAt, tags.length, true);
  tags.forEach(([tag, type, count, v], i) => {
    const e = ifdAt + 2 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
    const inline = type === SHORT && count === 1;
    if (inline) dv.setUint16(e + 8, v as number, true); else dv.setUint32(e + 8, v as number, true);
  });
  dv.setUint32(ifdAt + 2 + tags.length * 12, 0, true); // no next IFD
  for (let i = 0; i < spp; i++) dv.setUint16(bpsAt + i * 2, 8, true);
  const res = Math.round(dpi * 100);
  dv.setUint32(xresAt, res, true); dv.setUint32(xresAt + 4, 100, true);
  dv.setUint32(yresAt, res, true); dv.setUint32(yresAt + 4, 100, true);
  let p = pixAt;
  for (let i = 0; i < w * h; i++) {
    out[p++] = data[i * 4]!; out[p++] = data[i * 4 + 1]!; out[p++] = data[i * 4 + 2]!;
    if (alpha) out[p++] = data[i * 4 + 3]!;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// TIFF reader: 8-bit grey, palette, RGB, RGBA; uncompressed, LZW, Deflate, PackBits; strips

export interface DecodedImage { width: number; height: number; data: Uint8ClampedArray; dpi: number | null }

export function isTIFF(b: Uint8Array): boolean {
  return b.length >= 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42));
}

export async function decodeTIFF(b: Uint8Array): Promise<DecodedImage> {
  if (!isTIFF(b)) throw new Error('Not a TIFF file.');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[0] === 0x49;
  const u16 = (o: number) => dv.getUint16(o, le), u32 = (o: number) => dv.getUint32(o, le);
  const ifd = u32(4), n = u16(ifd);
  const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const tag = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12, id = u16(e), type = u16(e + 2), count = u32(e + 4);
    const sz = (SIZE[type] ?? 1) * count;
    const at = sz <= 4 ? e + 8 : u32(e + 8);
    const vals: number[] = [];
    for (let k = 0; k < Math.min(count, 1 << 20); k++) {
      if (type === 3 || type === 8) vals.push(u16(at + k * 2));
      else if (type === 4 || type === 9) vals.push(u32(at + k * 4));
      else if (type === 5) vals.push(u32(at + k * 8) / (u32(at + k * 8 + 4) || 1));
      else vals.push(b[at + k]!);
    }
    tag.set(id, vals);
  }
  const one = (t: number, d?: number) => tag.get(t)?.[0] ?? d;
  const w = one(256), h = one(257);
  if (!w || !h) throw new Error('The TIFF has no image size.');
  if (tag.has(322)) throw new Error('Tiled TIFF files cannot be opened yet.');
  const bps = tag.get(258) ?? [1];
  if (bps.some((v) => v !== 8)) throw new Error(`${bps[0]}-bit TIFF files cannot be opened yet (8-bit only).`);
  const spp = one(277, 1)!, photo = one(262, 2)!, comp = one(259, 1)!, pred = one(317, 1)!;
  if (one(284, 1) !== 1) throw new Error('Planar TIFF files cannot be opened yet.');
  if (![0, 1, 2, 3].includes(photo)) throw new Error('Only greyscale, RGB and palette TIFF files can be opened (not CMYK or Lab).');
  const offsets = tag.get(273) ?? [], counts = tag.get(279) ?? [];
  const rps = one(278, h)!;
  const rowBytes = w * spp;
  const raw = new Uint8Array(rowBytes * h);
  let pos = 0;
  for (let s = 0; s < offsets.length; s++) {
    const src = b.subarray(offsets[s]!, offsets[s]! + (counts[s] ?? 0));
    const want = Math.min(rps, h - s * rps) * rowBytes;
    let strip: Uint8Array;
    if (comp === 1) strip = src;
    else if (comp === 5) strip = lzwTiff(src, want);
    else if (comp === 8 || comp === 32946) strip = await inflate(src);
    else if (comp === 32773) strip = packBits(src, want);
    else throw new Error(`This TIFF compression (${comp}) cannot be opened yet.`);
    raw.set(strip.subarray(0, Math.min(want, raw.length - pos)), pos);
    pos += want;
  }
  if (pred === 2) for (let y = 0; y < h; y++) for (let x = spp; x < rowBytes; x++) raw[y * rowBytes + x] = (raw[y * rowBytes + x]! + raw[y * rowBytes + x - spp]!) & 255;
  const out = new Uint8ClampedArray(w * h * 4);
  const cmap = tag.get(320);
  const extra = tag.get(338)?.[0];
  for (let i = 0; i < w * h; i++) {
    const s = i * spp, o = i * 4;
    if (photo === 2) {
      out[o] = raw[s]!; out[o + 1] = raw[s + 1]!; out[o + 2] = raw[s + 2]!;
      let a = spp >= 4 ? raw[s + 3]! : 255;
      if (spp >= 4 && extra === 1 && a > 0) { // associated (premultiplied) alpha
        for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, (raw[s + c]! * 255) / a);
      }
      out[o + 3] = a;
    } else if (photo === 3 && cmap) {
      const k = raw[s]!, n3 = cmap.length / 3;
      out[o] = cmap[k]! >> 8; out[o + 1] = cmap[n3 + k]! >> 8; out[o + 2] = cmap[2 * n3 + k]! >> 8; out[o + 3] = 255;
    } else {
      const g = photo === 0 ? 255 - raw[s]! : raw[s]!;
      out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = spp >= 2 ? raw[s + 1]! : 255;
    }
  }
  const xres = one(282), unit = one(296, 2);
  const dpi = xres ? (unit === 3 ? xres * 2.54 : unit === 2 ? xres : null) : null;
  return { width: w, height: h, data: out, dpi: dpi ? Math.round(dpi * 100) / 100 : null };
}

function packBits(src: Uint8Array, want: number): Uint8Array {
  const out = new Uint8Array(want);
  let i = 0, o = 0;
  while (i < src.length && o < want) {
    const n = (src[i++]! << 24) >> 24;
    if (n >= 0) { for (let k = 0; k <= n && o < want; k++) out[o++] = src[i++]!; }
    else if (n !== -128) { const v = src[i++]!; for (let k = 0; k < 1 - n && o < want; k++) out[o++] = v; }
  }
  return out;
}

/** TIFF LZW (MSB-first codes, early change). */
function lzwTiff(src: Uint8Array, want: number): Uint8Array {
  const out = new Uint8Array(want);
  let o = 0, bitPos = 0, size = 9;
  const dict: Uint8Array[] = [];
  const reset = () => { dict.length = 258; size = 9; };
  for (let i = 0; i < 256; i++) dict[i] = new Uint8Array([i]);
  reset();
  const read = () => {
    let v = 0;
    for (let k = 0; k < size; k++) {
      const byte = src[(bitPos >> 3)] ?? 0;
      v = (v << 1) | ((byte >> (7 - (bitPos & 7))) & 1);
      bitPos++;
    }
    return v;
  };
  let prev: Uint8Array | null = null;
  while (o < want && bitPos + size <= src.length * 8) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { reset(); prev = null; continue; }
    let entry: Uint8Array;
    if (code < dict.length) entry = dict[code]!;
    else if (prev) { entry = new Uint8Array(prev.length + 1); entry.set(prev); entry[prev.length] = prev[0]!; }
    else break;
    out.set(entry.subarray(0, Math.min(entry.length, want - o)), o);
    o += entry.length;
    if (prev) { const ne = new Uint8Array(prev.length + 1); ne.set(prev); ne[prev.length] = entry[0]!; dict.push(ne); }
    prev = entry;
    if (dict.length + 1 >= (1 << size) && size < 12) size++;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// GIF: median-cut palette (up to 256 colours, one kept for transparency) and LZW

export function encodeGIF(img: RGBAImage): Uint8Array {
  const { width: w, height: h, data } = img;
  const transparent = (() => { for (let i = 3; i < data.length; i += 4) if (data[i]! < 128) return true; return false; })();
  const palette = medianCut(data, transparent ? 255 : 256);
  const tIndex = transparent ? palette.length : -1;
  const cache = new Int16Array(32768).fill(-1);
  const idx = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (transparent && data[i * 4 + 3]! < 128) { idx[i] = tIndex; continue; }
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let k = cache[key]!;
    if (k < 0) { k = nearest(palette, r, g, b); cache[key] = k; }
    idx[i] = k;
  }
  const table = new Uint8Array(768);
  palette.forEach((c, i) => { table[i * 3] = c[0]; table[i * 3 + 1] = c[1]; table[i * 3 + 2] = c[2]; });
  const lzw = lzwGif(idx, 8);
  const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0xf7, 0, 0];
  const gce = transparent ? [0x21, 0xf9, 4, 1, 0, 0, tIndex, 0] : [];
  const desc = [0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 8];
  const out = new Uint8Array(head.length + 768 + gce.length + desc.length + lzw.length + 2);
  let p = 0;
  out.set(head, p); p += head.length; out.set(table, p); p += 768;
  out.set(gce, p); p += gce.length; out.set(desc, p); p += desc.length;
  out.set(lzw, p); p += lzw.length;
  out[p++] = 0; out[p] = 0x3b;
  return out;
}

type RGB = [number, number, number];

function nearest(pal: RGB[], r: number, g: number, b: number): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const c = pal[i]!, d = (c[0] - r) ** 2 * 2 + (c[1] - g) ** 2 * 4 + (c[2] - b) ** 2 * 3;
    if (d < bd) { bd = d; best = i; if (d === 0) break; }
  }
  return best;
}

/** Median cut over a 15-bit colour histogram. */
function medianCut(data: Uint8ClampedArray | Uint8Array, max: number): RGB[] {
  const hist = new Uint32Array(32768);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    hist[((data[i]! >> 3) << 10) | ((data[i + 1]! >> 3) << 5) | (data[i + 2]! >> 3)]!++;
  }
  const colors: number[] = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) colors.push(k);
  if (!colors.length) return [[0, 0, 0]];
  const ch = (k: number, c: number) => (c === 0 ? k >> 10 : c === 1 ? (k >> 5) & 31 : k & 31);
  // few colours: keep them all exactly
  if (colors.length <= max) return colors.map((k) => [ch(k, 0) * 8 + 4, ch(k, 1) * 8 + 4, ch(k, 2) * 8 + 4] as RGB).map(exact(data));
  let boxes: number[][] = [colors];
  while (boxes.length < max) {
    // split the box with the most pixels × widest range
    let bi = -1, score = -1, axis = 0;
    boxes.forEach((bx, i) => {
      if (bx.length < 2) return;
      let total = 0;
      const lo = [31, 31, 31], hi = [0, 0, 0];
      for (const k of bx) { total += hist[k]!; for (let c = 0; c < 3; c++) { const v = ch(k, c); if (v < lo[c]!) lo[c] = v; if (v > hi[c]!) hi[c] = v; } }
      const ranges = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
      const a = ranges.indexOf(Math.max(...ranges));
      const s = ranges[a]! * Math.sqrt(total);
      if (s > score) { score = s; bi = i; axis = a; }
    });
    if (bi < 0 || score <= 0) break;
    const bx = boxes[bi]!.sort((p, q) => ch(p, axis) - ch(q, axis));
    let total = 0; for (const k of bx) total += hist[k]!;
    let acc = 0, cut = 1;
    for (let i = 0; i < bx.length - 1; i++) { acc += hist[bx[i]!]!; if (acc >= total / 2) { cut = i + 1; break; } }
    boxes = [...boxes.slice(0, bi), bx.slice(0, cut), bx.slice(cut), ...boxes.slice(bi + 1)];
  }
  return boxes.map((bx) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const k of bx) { const c = hist[k]!; r += (ch(k, 0) * 8 + 4) * c; g += (ch(k, 1) * 8 + 4) * c; b += (ch(k, 2) * 8 + 4) * c; n += c; }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)] as RGB;
  });
}

/** With few colours, use each bucket's real average colour instead of its centre. */
function exact(data: Uint8ClampedArray | Uint8Array) {
  const sums = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const k = ((data[i]! >> 3) << 10) | ((data[i + 1]! >> 3) << 5) | (data[i + 2]! >> 3);
    const s = sums.get(k) ?? [0, 0, 0, 0];
    s[0] += data[i]!; s[1] += data[i + 1]!; s[2] += data[i + 2]!; s[3]++;
    sums.set(k, s);
  }
  return (c: RGB): RGB => {
    const k = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3), s = sums.get(k);
    return s ? [Math.round(s[0] / s[3]), Math.round(s[1] / s[3]), Math.round(s[2] / s[3])] : c;
  };
}

/** GIF LZW, LSB-first codes, packed into 255-byte sub-blocks (min code size byte not included). */
function lzwGif(idx: Uint8Array, min: number): Uint8Array {
  const bytes: number[] = [];
  let cur = 0, bits = 0;
  const clear = 1 << min, eoi = clear + 1;
  let size = min + 1, next = eoi + 1;
  let table = new Map<number, number>();
  const emit = (code: number) => {
    cur |= code << bits; bits += size;
    while (bits >= 8) { bytes.push(cur & 255); cur >>>= 8; bits -= 8; }
  };
  emit(clear);
  if (!idx.length) { emit(eoi); }
  else {
    let prefix = idx[0]!;
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i]!, key = (prefix << 8) | k;
      const hit = table.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix);
      if (next === 4096) { emit(clear); table = new Map(); size = min + 1; next = eoi + 1; }
      else { if (next >= 1 << size) size++; table.set(key, next++); }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
  }
  if (bits > 0) bytes.push(cur & 255);
  const out = new Uint8Array(bytes.length + Math.ceil(bytes.length / 255));
  let p = 0;
  for (let i = 0; i < bytes.length; i += 255) {
    const n = Math.min(255, bytes.length - i);
    out[p++] = n;
    for (let k = 0; k < n; k++) out[p++] = bytes[i + k]!;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// SVG and PDF wrappers, JPEG resolution

/** An SVG at the document's physical size that shows the PNG. */
export function svgWithPng(png: Uint8Array, w: number, h: number, dpi: number): Uint8Array {
  let bin = '';
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  const mm = (px: number) => Math.round((px / dpi) * 25.4 * 1000) / 1000;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${mm(w)}mm" height="${mm(h)}mm" viewBox="0 0 ${w} ${h}">\n`
    + `  <image width="${w}" height="${h}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${btoa(bin)}"/>\n</svg>\n`;
  return new TextEncoder().encode(svg);
}

/** A one-page PDF at the document's physical size (transparent areas print white). */
export async function pdfOfImage(img: RGBAImage, dpi: number, title?: string): Promise<Uint8Array> {
  const widthMm = (img.width / dpi) * 25.4, heightMm = (img.height / dpi) * 25.4;
  return buildPdf([{ widthMm, heightMm, images: [{ rectMm: { x: 0, y: 0, w: widthMm, h: heightMm }, width: img.width, height: img.height, pixels: img.data, channels: 4 }] }], streamDeflate, { title });
}

/** The resolution in a JPEG's JFIF header, or null when it has none (or only an aspect ratio). */
export function readJpegDpi(jpg: Uint8Array): number | null {
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8 || jpg[2] !== 0xff || jpg[3] !== 0xe0 || jpg.length < 18) return null;
  if (String.fromCharCode(jpg[6]!, jpg[7]!, jpg[8]!, jpg[9]!) !== 'JFIF') return null;
  const x = (jpg[14]! << 8) | jpg[15]!;
  if (!x) return null;
  return jpg[13] === 1 ? x : jpg[13] === 2 ? Math.round(x * 2.54 * 100) / 100 : null;
}

/** Write the resolution into a JPEG's JFIF header (browsers write none). */
export function setJpegDpi(jpg: Uint8Array, dpi: number): Uint8Array {
  // FF D8, then APP0 "JFIF\0": version(2) units(1) Xdensity(2) Ydensity(2)
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8 || jpg[2] !== 0xff || jpg[3] !== 0xe0) return jpg;
  if (String.fromCharCode(jpg[6]!, jpg[7]!, jpg[8]!, jpg[9]!) !== 'JFIF') return jpg;
  const out = jpg.slice();
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  out[13] = 1; out[14] = d >> 8; out[15] = d & 255; out[16] = d >> 8; out[17] = d & 255;
  return out;
}
