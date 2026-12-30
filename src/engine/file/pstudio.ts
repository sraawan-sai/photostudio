/**
 * PhotoStudio's own document format (.pstudio), version 1.
 *
 * Everything the document model holds is kept exactly: layers (pixels, bounds past the canvas,
 * name, visibility, lock, opacity, blend mode), groups, links, guides, the selection, resolution
 * and the active layer. Nothing is flattened or converted.
 *
 * Layout (all integers little-endian):
 *   0   "PSTUDIO\n"                 8-byte signature
 *   8   u32 format version          (1)
 *   12  u32 minimum reader version  (a newer file a reader can still open sets this lower)
 *   16  u32 manifest length N
 *   20  N bytes manifest, UTF-8 JSON (see `Manifest`)
 *   ... binary chunks; each one is referenced from the manifest by { offset, length } and is
 *       deflate (zlib) compressed: layer RGBA pixels, the selection mask, a composite preview
 *
 * A reader ignores manifest fields it does not know, so later versions can add fields freely;
 * a change old readers cannot handle raises `minReader`.
 */
import { PSDocument, type Layer, type LayerGroup } from '../document/Document';
import type { BlendMode, Guide } from '../document/types';
import { fromMask } from '../document/selection';
import type { PsdIssue } from '../psd/psd';

export const PSTUDIO_VERSION = 1;
const SIGNATURE = 'PSTUDIO\n';
const HEADER = 20;

interface Chunk { offset: number; length: number }

interface ManifestLayer {
  id: string; name: string; kind: 'raster'; visible: boolean; locked: boolean; opacity: number; blendMode: BlendMode;
  x: number; y: number; width: number; height: number; groupId?: string; linkId?: string; pixels: Chunk;
}

export interface Manifest {
  format: 'pstudio';
  version: number;
  app?: string;
  saved?: string;
  document: { name: string; width: number; height: number; resolution: number; colorMode: string; bitDepth: number };
  layers: ManifestLayer[]; // bottom → top
  groups: LayerGroup[];
  guides: Guide[];
  activeLayerId: string | null;
  selection?: { x: number; y: number; width: number; height: number; mask: Chunk } | null;
  /** flattened RGBA preview of the whole canvas (for thumbnails; not needed to open the file) */
  composite?: Chunk;
}

export type Compress = (data: Uint8Array) => Promise<Uint8Array>;

export const deflate: Compress = async (data) => {
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};
export const inflate: Compress = async (data) => {
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

/** True when the bytes start with the .pstudio signature. */
export function isPstudio(bytes: Uint8Array): boolean {
  if (bytes.length < SIGNATURE.length) return false;
  for (let i = 0; i < SIGNATURE.length; i++) if (bytes[i] !== SIGNATURE.charCodeAt(i)) return false;
  return true;
}

/** Write the document as .pstudio bytes. */
export async function writePstudio(doc: PSDocument, opts: { app?: string; preview?: boolean } = {}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let at = 0;
  const add = async (raw: Uint8Array): Promise<Chunk> => {
    const z = await deflate(raw);
    chunks.push(z);
    const c = { offset: at, length: z.length };
    at += z.length;
    return c;
  };

  const layers: ManifestLayer[] = [];
  for (const l of doc.layers) {
    layers.push({
      id: l.id, name: l.name, kind: 'raster', visible: l.visible, locked: l.locked, opacity: l.opacity, blendMode: l.blendMode,
      x: l.x, y: l.y, width: l.width, height: l.height,
      ...(l.groupId ? { groupId: l.groupId } : {}), ...(l.linkId ? { linkId: l.linkId } : {}),
      pixels: await add(new Uint8Array(l.pixels.buffer, l.pixels.byteOffset, l.pixels.byteLength)),
    });
  }
  const used = new Set<string>();
  for (const l of doc.layers) for (const g of doc.groupChain(l.groupId)) used.add(g.id);
  const s = doc.selection;
  const manifest: Manifest = {
    format: 'pstudio',
    version: PSTUDIO_VERSION,
    ...(opts.app ? { app: opts.app } : {}),
    saved: new Date().toISOString(),
    document: { name: doc.name, width: doc.width, height: doc.height, resolution: doc.resolution, colorMode: doc.colorMode, bitDepth: doc.bitDepth },
    layers,
    groups: doc.groups.filter((g) => used.has(g.id)).map((g) => ({ ...g })),
    guides: doc.guides.map((g) => ({ ...g })),
    activeLayerId: doc.activeLayerId,
    selection: s ? { x: 0, y: 0, width: s.width, height: s.height, mask: await add(new Uint8Array(s.mask.buffer, s.mask.byteOffset, s.mask.byteLength)) } : null,
    ...(opts.preview === false ? {} : { composite: await add(new Uint8Array(doc.composite())) }),
  };

  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const out = new Uint8Array(HEADER + json.length + at);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < SIGNATURE.length; i++) out[i] = SIGNATURE.charCodeAt(i);
  dv.setUint32(8, PSTUDIO_VERSION, true);
  dv.setUint32(12, 1, true);
  dv.setUint32(16, json.length, true);
  out.set(json, HEADER);
  let p = HEADER + json.length;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

export interface PstudioReadResult { doc: PSDocument | null; issues: PsdIssue[] }

/** Read .pstudio bytes into a new document. Damaged or too-new files are refused with a reason. */
export async function readPstudio(bytes: Uint8Array, fileName?: string): Promise<PstudioReadResult> {
  const fail = (message: string): PstudioReadResult => ({ doc: null, issues: [{ level: 'error', message }] });
  if (!isPstudio(bytes) || bytes.length < HEADER) return fail('This is not a PhotoStudio document.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(8, true), minReader = dv.getUint32(12, true), n = dv.getUint32(16, true);
  if (minReader > PSTUDIO_VERSION) return fail(`This document was saved by a newer PhotoStudio (format ${version}). Update PhotoStudio to open it.`);
  if (HEADER + n > bytes.length) return fail('The document is damaged (its contents list is cut short).');
  let m: Manifest;
  try {
    m = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER, HEADER + n))) as Manifest;
  } catch {
    return fail('The document is damaged (its contents list cannot be read).');
  }
  if (m.format !== 'pstudio' || !m.document || !Array.isArray(m.layers)) return fail('The document is damaged (unknown contents).');
  const base = HEADER + n;
  const chunk = async (c: Chunk | undefined, expect: number, what: string): Promise<Uint8Array> => {
    if (!c || !Number.isInteger(c.offset) || !Number.isInteger(c.length) || c.offset < 0 || base + c.offset + c.length > bytes.length) {
      throw new Error(`The document is damaged (${what} is missing).`);
    }
    const raw = await inflate(bytes.subarray(base + c.offset, base + c.offset + c.length));
    if (raw.length !== expect) throw new Error(`The document is damaged (${what} has the wrong size).`);
    return raw;
  };

  const issues: PsdIssue[] = [];
  const d = m.document;
  let doc: PSDocument;
  try {
    doc = new PSDocument({
      name: fileName ?? d.name, width: d.width, height: d.height, resolution: d.resolution,
      colorMode: d.colorMode as PSDocument['colorMode'], bitDepth: d.bitDepth as PSDocument['bitDepth'], background: 'transparent',
    });
    const layers: Layer[] = [];
    for (const ml of m.layers) {
      if (ml.kind !== 'raster') { issues.push({ level: 'warning', message: `Layer "${ml.name}" is a kind this version cannot open; it was left out.` }); continue; }
      const l = doc.createRasterLayer(ml.name, { x: ml.x, y: ml.y, width: ml.width, height: ml.height });
      l.id = ml.id; l.visible = ml.visible; l.locked = ml.locked; l.opacity = ml.opacity; l.blendMode = ml.blendMode;
      if (ml.groupId) l.groupId = ml.groupId;
      if (ml.linkId) l.linkId = ml.linkId;
      l.pixels.set(await chunk(ml.pixels, ml.width * ml.height * 4, `the pixels of "${ml.name}"`));
      layers.push(l);
    }
    if (!layers.length) layers.push(doc.createRasterLayer('Layer 1'));
    doc.layers = layers;
    doc.groups = (m.groups ?? []).map((g) => ({ ...g }));
    doc.guides = (m.guides ?? []).map((g) => ({ ...g }));
    doc.activeLayerId = layers.some((l) => l.id === m.activeLayerId) ? m.activeLayerId : layers[layers.length - 1]!.id;
    const ms = m.selection;
    if (ms && ms.width === doc.width && ms.height === doc.height) {
      const mask = new Uint8ClampedArray(await chunk(ms.mask, ms.width * ms.height, 'the selection'));
      doc.selection = fromMask(mask, ms.width, ms.height);
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  for (const l of doc.layers) l.revision += 1;
  doc.touch('layers', true);
  doc.dirty = false;
  doc.history.clear();
  return { doc, issues };
}
