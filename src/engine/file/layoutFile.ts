/**
 * A saved A4 Print Layout (.pstudio with kind "print-layout"): the page setup, every frame's
 * fit/alignment/crop, and the ORIGINAL image files, so the layout can be reopened and changed
 * (swap pictures, change fit, margins or count) instead of only being a flattened page.
 *
 * Same container as a document (see pstudio.ts): signature, version, lowest reader, manifest
 * length, JSON manifest, then chunks. Image chunks are the image files as they were (already
 * compressed), not re-encoded.
 */
import type { PrintLayout } from '../print/layout';
import { isPstudio } from './pstudio';

const SIGNATURE = 'PSTUDIO\n';
const HEADER = 20;
export const LAYOUT_VERSION = 1;

export interface LayoutImage { imageId: string; name: string; type: string; data: Uint8Array }

interface LayoutManifest {
  format: 'pstudio';
  kind: 'print-layout';
  version: number;
  saved?: string;
  layout: PrintLayout;
  images: { imageId: string; name: string; type: string; offset: number; length: number }[];
}

/** 'document', 'print-layout', or null when the bytes are not a readable .pstudio file. */
export function pstudioKind(bytes: Uint8Array): 'document' | 'print-layout' | null {
  if (!isPstudio(bytes) || bytes.length < HEADER) return null;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16, true);
  if (HEADER + n > bytes.length) return 'document'; // let the document reader explain the damage
  try {
    const m = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER, HEADER + n))) as { kind?: string };
    return m.kind === 'print-layout' ? 'print-layout' : 'document';
  } catch {
    return 'document';
  }
}

export function writeLayoutFile(layout: PrintLayout, images: LayoutImage[]): Uint8Array {
  let at = 0;
  const used = new Set(layout.frames.map((f) => f.image?.imageId).filter(Boolean));
  const keep = images.filter((i) => used.has(i.imageId));
  const manifest: LayoutManifest = {
    format: 'pstudio', kind: 'print-layout', version: LAYOUT_VERSION, saved: new Date().toISOString(),
    layout,
    images: keep.map((i) => { const e = { imageId: i.imageId, name: i.name, type: i.type, offset: at, length: i.data.length }; at += i.data.length; return e; }),
  };
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const out = new Uint8Array(HEADER + json.length + at);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < SIGNATURE.length; i++) out[i] = SIGNATURE.charCodeAt(i);
  dv.setUint32(8, LAYOUT_VERSION, true);
  dv.setUint32(12, 1, true);
  dv.setUint32(16, json.length, true);
  out.set(json, HEADER);
  let p = HEADER + json.length;
  for (const i of keep) { out.set(i.data, p); p += i.data.length; }
  return out;
}

export function readLayoutFile(bytes: Uint8Array): { layout: PrintLayout; images: LayoutImage[] } {
  if (pstudioKind(bytes) !== 'print-layout') throw new Error('This is not a PhotoStudio print layout.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(12, true) > LAYOUT_VERSION) throw new Error('This layout was saved by a newer PhotoStudio. Update PhotoStudio to open it.');
  const n = dv.getUint32(16, true);
  const m = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER, HEADER + n))) as LayoutManifest;
  if (!m.layout || !Array.isArray(m.layout.frames) || !Array.isArray(m.images)) throw new Error('The layout file is damaged.');
  const base = HEADER + n;
  const images = m.images.map((e) => {
    if (e.offset < 0 || base + e.offset + e.length > bytes.length) throw new Error(`The layout file is damaged (picture "${e.name}" is missing).`);
    return { imageId: e.imageId, name: e.name, type: e.type, data: bytes.slice(base + e.offset, base + e.offset + e.length) };
  });
  return { layout: m.layout, images };
}
