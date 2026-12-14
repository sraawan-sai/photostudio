/**
 * Minimal, dependency-free PDF 1.4 writer for print output.
 * Each image is an RGB FlateDecode XObject placed at an exact position in points,
 * so geometry is exact in the PDF regardless of raster rounding.
 */
import { PT_PER_MM, type RectMm } from './layout';

export interface PdfImage {
  /** page position in mm (top-left origin, like the layout) */
  rectMm: RectMm;
  width: number;
  height: number;
  /** RGBA or RGB pixels; alpha is composited over white */
  pixels: Uint8Array | Uint8ClampedArray;
  channels: 3 | 4;
}

export interface PdfPage { widthMm: number; heightMm: number; images: PdfImage[] }

export type Deflate = (data: Uint8Array) => Promise<Uint8Array>;

const enc = new TextEncoder();
const num = (v: number) => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};

function toRGB(img: PdfImage): Uint8Array {
  if (img.channels === 3) return img.pixels instanceof Uint8Array ? img.pixels : new Uint8Array(img.pixels);
  const n = img.width * img.height;
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = img.pixels[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(img.pixels[i * 4 + c]! * a + 255 * (1 - a));
  }
  return out;
}

export async function buildPdf(pages: PdfPage[], deflate: Deflate, meta: { title?: string } = {}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); pos += u.length; };
  const objects: ((id: number) => Promise<void>)[] = [];
  const startObj = (id: number) => { offsets[id] = pos; push(`${id} 0 obj\n`); };

  // ids: 1 catalog, 2 pages, 3 info, then per page: page, content, images...
  let nextId = 4;
  const pageIds: number[] = [];
  const plan = pages.map((p) => {
    const pageId = nextId++, contentId = nextId++;
    const imageIds = p.images.map(() => nextId++);
    pageIds.push(pageId);
    return { p, pageId, contentId, imageIds };
  });

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  objects.push(async () => { startObj(1); push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'); });
  objects.push(async () => { startObj(2); push(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`); });
  objects.push(async () => {
    startObj(3);
    const title = (meta.title ?? 'PhotoStudio print').replace(/[()\\]/g, '');
    push(`<< /Producer (PhotoStudio) /Title (${title}) >>\nendobj\n`);
  });

  for (const { p, pageId, contentId, imageIds } of plan) {
    const W = p.widthMm * PT_PER_MM, H = p.heightMm * PT_PER_MM;
    const box = `[0 0 ${num(W)} ${num(H)}]`;
    objects.push(async () => {
      startObj(pageId);
      const xo = imageIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ');
      push(`<< /Type /Page /Parent 2 0 R /MediaBox ${box} /TrimBox ${box} /BleedBox ${box} /Resources << /XObject << ${xo} >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
    });
    objects.push(async () => {
      const ops = p.images.map((img, i) => {
        const w = img.rectMm.w * PT_PER_MM, h = img.rectMm.h * PT_PER_MM;
        const x = img.rectMm.x * PT_PER_MM, y = H - (img.rectMm.y + img.rectMm.h) * PT_PER_MM;
        return `q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /Im${i} Do Q`;
      }).join('\n');
      const body = enc.encode(ops + '\n');
      startObj(contentId);
      push(`<< /Length ${body.length} >>\nstream\n`); push(body); push('\nendstream\nendobj\n');
    });
    p.images.forEach((img, i) => {
      objects.push(async () => {
        const data = await deflate(toRGB(img));
        startObj(imageIds[i]!);
        push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false /Filter /FlateDecode /Length ${data.length} >>\nstream\n`);
        push(data); push('\nendstream\nendobj\n');
      });
    });
  }

  for (let id = 1; id < nextId; id++) {
    // objects are pushed in id order
    await objects[id - 1]!(id);
  }
  const xref = pos;
  let x = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (let id = 1; id < nextId; id++) x += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${nextId} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** zlib-wrapped deflate via the platform CompressionStream (browser, Electron, Node ≥ 18). */
export const streamDeflate: Deflate = async (data) => {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
};
