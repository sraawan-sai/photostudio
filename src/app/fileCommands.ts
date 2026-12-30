/**
 * File › Save / Save As (.pss, .psd or a flattened copy), Export As (PNG, JPEG, WebP, BMP, TIFF, GIF, SVG, PDF, PSD)
 * and closing documents with unsaved changes (Phase 9).
 */
import { imageOps, getDocument, type PSDocument } from '@engine/index';
import { writePstudio } from '@engine/file/pstudio';
import * as fmt from '@engine/file/formats';
import { setPngDpi } from '@engine/print/png';
import { activeDocument, useDocuments } from '../store/documentStore';
import { useDialogs } from '../store/dialogStore';
import { useInfo } from '../store/infoStore';
import { desktop, saveBytes } from './platform';

const status = (m: string) => useInfo.getState().set({ message: m });
const baseName = (n: string) => n.replace(/\.[^.]+$/, '');
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const sizeText = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------------------------------------------------------------------------------------------
// Save

let appVersion = '';
void desktop?.appInfo().then((i) => { appVersion = i.version; }).catch(() => undefined);

/** File types offered by Save As. The first two keep layers; the rest save one flattened copy. */
export const SAVE_TYPES: { ext: string; name: string; layered: boolean }[] = [
  { ext: 'pss', name: 'PhotoStudio Document (keeps everything)', layered: true },
  { ext: 'psd', name: 'Photoshop Document (layers)', layered: true },
  { ext: 'png', name: 'PNG Image (flattened copy)', layered: false },
  { ext: 'jpg', name: 'JPEG Image (flattened copy)', layered: false },
  { ext: 'webp', name: 'WebP Image (flattened copy)', layered: false },
  { ext: 'tif', name: 'TIFF Image (flattened copy)', layered: false },
  { ext: 'bmp', name: 'BMP Image (flattened copy)', layered: false },
  { ext: 'gif', name: 'GIF Image (flattened copy)', layered: false },
  { ext: 'pdf', name: 'PDF Document (flattened copy)', layered: false },
  { ext: 'svg', name: 'SVG Image (flattened copy)', layered: false },
];
const EXT_ALIAS: Record<string, string> = { pstudio: 'pss', jpeg: 'jpg', tiff: 'tif' };
const extOf = (p: string) => { const e = (/\.([^.\\/]+)$/.exec(p)?.[1] ?? '').toLowerCase(); return EXT_ALIAS[e] ?? e; };
const isLayeredPath = (p: string | null): p is string => !!p && ['pss', 'psd'].includes(extOf(p));

/** The document in a given file type (by extension). */
async function bytesFor(doc: PSDocument, ext: string): Promise<Uint8Array> {
  if (ext === 'pss') return writePstudio(doc, { app: appVersion ? `PhotoStudio ${appVersion}` : 'PhotoStudio' });
  const format = (EXPORT_FORMATS.find((f) => f.id === ext)?.id ?? null) as ExportFormat | null;
  if (!format) throw new Error(`PhotoStudio cannot save .${ext} files.`);
  return encodeDocument(doc, { format, quality: 0.92, scale: 100, matte: { r: 255, g: 255, b: 255 } });
}

/**
 * File › Save (Ctrl+S): write back to the .pss or .psd file this document came from or was saved
 * to; otherwise (and for Save As) ask where and in which format. Resolves to true once written.
 */
export async function saveDocument(doc: PSDocument | null | undefined = activeDocument(), forceAsk = false): Promise<boolean> {
  if (!doc) return false;
  let target: string | null = !forceAsk && desktop && isLayeredPath(doc.filePath) ? doc.filePath : null;
  if (!target && desktop?.pickSavePath) {
    // offer the document's own layered type first (a PSD stays a PSD), PhotoStudio otherwise
    const first = isLayeredPath(doc.filePath) ? extOf(doc.filePath) : 'pss';
    const types = [...SAVE_TYPES].sort((a, b) => (b.ext === first ? 1 : 0) - (a.ext === first ? 1 : 0));
    target = await desktop.pickSavePath(`${baseName(doc.name)}.${first}`, types.map((t) => ({ name: t.name, extensions: t.ext === 'jpg' ? ['jpg', 'jpeg'] : t.ext === 'tif' ? ['tif', 'tiff'] : [t.ext] })));
    if (!target) { status('Save cancelled.'); return false; }
  }
  const ext = target ? extOf(target) : 'pss';
  status(`Saving ${target ? fileName(target) : doc.name}…`);
  let bytes: Uint8Array;
  try {
    bytes = await bytesFor(doc, ext);
  } catch (e) {
    useDialogs.getState().showAlert('Could not save', (e as Error).message || String(e));
    status('');
    return false;
  }
  let saved: string | null = null;
  if (target && desktop) {
    try { if (await desktop.write(target, bytes)) saved = target; } catch (e) {
      useDialogs.getState().showAlert('Could not save', `${fileName(target)}: ${(e as Error).message || String(e)}`);
      return false;
    }
  } else {
    // browser: download a PhotoStudio document
    saved = await saveBytes(`${baseName(doc.name)}.pss`, bytes, 'application/x-photostudio');
  }
  if (!saved) { status('Save cancelled.'); return false; }
  if (!['pss', 'psd'].includes(ext)) {
    // a flattened copy: the open document keeps its layers, its file and its unsaved state
    status(`Saved a flattened copy as ${fileName(saved)} (${sizeText(bytes.length)}). To keep the layers, save as .pss or .psd.`);
    return true;
  }
  doc.filePath = desktop ? saved : null;
  doc.name = fileName(saved);
  doc.dirty = false;
  doc.touch('view');
  useDocuments.setState((s) => ({ rev: s.rev + 1 }));
  status(`Saved ${doc.name} (${sizeText(bytes.length)}, ${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'})`);
  return true;
}
// ---------------------------------------------------------------------------------------------
// Closing with unsaved changes

/** Close a document; when it has unsaved changes, ask first (Save / Don't Save / Cancel). */
export function requestClose(id: string): void {
  const doc = useDocuments.getState().docs.find((d) => d.id === id);
  if (!doc) return;
  if (!doc.dirty) { useDocuments.getState().closeDocument(id); return; }
  useDocuments.getState().setActive(id);
  useDialogs.getState().askUnsaved({ docId: id, then: () => useDocuments.getState().closeDocument(id) });
}

/** Close all documents, asking about each one with unsaved changes; `then` runs when all are closed. */
export function requestCloseAll(then?: () => void): void {
  const next = useDocuments.getState().docs[0];
  if (!next) { then?.(); return; }
  if (!next.dirty) { useDocuments.getState().closeDocument(next.id); requestCloseAll(then); return; }
  useDocuments.getState().setActive(next.id);
  useDialogs.getState().askUnsaved({ docId: next.id, then: () => { useDocuments.getState().closeDocument(next.id); requestCloseAll(then); } });
}

/** Answer of the unsaved-changes dialog. */
export async function answerUnsaved(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
  const ask = useDialogs.getState().unsaved;
  useDialogs.getState().askUnsaved(null);
  if (!ask || choice === 'cancel') { closingWindow = false; return; }
  const doc = getDocument(ask.docId);
  if (choice === 'save' && doc && !(await saveDocument(doc))) { closingWindow = false; return; }
  ask.then();
}

let closingWindow = false;
let allowWindowClose = false;
/** Let the window close without asking (installing an update, or after the questions were answered). */
export function allowClose(): void { allowWindowClose = true; }

/** Ask about unsaved documents before the window closes. */
export function guardWindowClose(): void {
  window.addEventListener('beforeunload', (e) => {
    if (allowWindowClose || !useDocuments.getState().docs.some((d) => d.dirty)) return;
    e.preventDefault();
    e.returnValue = '';
    if (closingWindow) return;
    closingWindow = true;
    requestCloseAll(() => { allowWindowClose = true; window.close(); });
  });
}

// ---------------------------------------------------------------------------------------------
// Export As

export type ExportFormat = 'png' | 'jpg' | 'webp' | 'bmp' | 'tif' | 'gif' | 'svg' | 'pdf' | 'psd';

export const EXPORT_FORMATS: { id: ExportFormat; label: string; mime: string; alpha: boolean; quality: boolean; note: string }[] = [
  { id: 'png', label: 'PNG', mime: 'image/png', alpha: true, quality: false, note: 'Lossless, keeps transparency. Layers are flattened.' },
  { id: 'jpg', label: 'JPEG', mime: 'image/jpeg', alpha: false, quality: true, note: 'Small files for photos. Layers are flattened and transparent areas get the matte colour.' },
  { id: 'webp', label: 'WebP', mime: 'image/webp', alpha: true, quality: true, note: 'Small files that keep transparency. Layers are flattened.' },
  { id: 'bmp', label: 'BMP', mime: 'image/bmp', alpha: false, quality: false, note: '24-bit Windows bitmap. Layers are flattened and transparent areas get the matte colour.' },
  { id: 'tif', label: 'TIFF', mime: 'image/tiff', alpha: true, quality: false, note: 'Uncompressed, keeps transparency and resolution (for print shops). Layers are flattened.' },
  { id: 'gif', label: 'GIF', mime: 'image/gif', alpha: true, quality: false, note: 'At most 256 colours; partly transparent pixels become fully clear or solid. Layers are flattened.' },
  { id: 'svg', label: 'SVG', mime: 'image/svg+xml', alpha: true, quality: false, note: 'The image inside an SVG at its printed size. Layers are flattened.' },
  { id: 'pdf', label: 'PDF', mime: 'application/pdf', alpha: false, quality: false, note: 'One page at the printed size (from the resolution). Transparent areas print white.' },
  { id: 'psd', label: 'PSD (layered)', mime: 'image/vnd.adobe.photoshop', alpha: true, quality: false, note: 'Keeps layers, groups, opacity and blend modes for Photoshop.' },
];

export interface ExportOptions {
  format: ExportFormat;
  /** 0..1 for JPEG / WebP */
  quality: number;
  /** output size in percent of the document */
  scale: number;
  /** colour behind transparent areas for formats without transparency */
  matte: { r: number; g: number; b: number };
}

async function canvasEncode(px: Uint8ClampedArray, w: number, h: number, mime: string, quality?: number): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(px.slice() as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, mime, quality));
  if (!blob || (blob.type && blob.type !== mime)) throw new Error(`This system cannot write ${mime.split('/')[1]!.toUpperCase()} images.`);
  return new Uint8Array(await blob.arrayBuffer());
}

/** Encode the flattened document in a format. */
export async function encodeDocument(doc: PSDocument, o: ExportOptions): Promise<Uint8Array> {
  if (o.format === 'psd') {
    const { exportPsdBytes, psdExportIssues } = await import('@engine/psd/psd');
    const errors = psdExportIssues(doc).filter((i) => i.level === 'error');
    if (errors.length) throw new Error(errors.map((e) => e.message).join('\n'));
    return exportPsdBytes(doc);
  }
  let w = doc.width, h = doc.height;
  let px = doc.composite();
  const s = o.scale / 100;
  if (Math.abs(s - 1) > 1e-6) {
    w = Math.max(1, Math.round(doc.width * s)); h = Math.max(1, Math.round(doc.height * s));
    px = imageOps.resampleRGBA(px, doc.width, doc.height, w, h);
  }
  // keep the printed size: the resolution scales with the pixels
  const dpi = doc.resolution * s;
  const info = EXPORT_FORMATS.find((f) => f.id === o.format)!;
  const img = { width: w, height: h, data: info.alpha ? px : fmt.flattenOnto({ width: w, height: h, data: px }, o.matte) };
  switch (o.format) {
    case 'png': return setPngDpi(await canvasEncode(img.data, w, h, 'image/png'), dpi);
    case 'jpg': return fmt.setJpegDpi(await canvasEncode(img.data, w, h, 'image/jpeg', o.quality), dpi);
    case 'webp': return canvasEncode(img.data, w, h, 'image/webp', o.quality);
    case 'bmp': return fmt.encodeBMP(img, dpi);
    case 'tif': return fmt.encodeTIFF(img, dpi, fmt.hasTransparency(img));
    case 'gif': return fmt.encodeGIF(img);
    case 'svg': return fmt.svgWithPng(await canvasEncode(img.data, w, h, 'image/png'), w, h, dpi);
    case 'pdf': return fmt.pdfOfImage(img, dpi, baseName(doc.name));
  }
}

export async function exportAs(o: ExportOptions): Promise<boolean> {
  const doc = activeDocument();
  if (!doc) return false;
  const info = EXPORT_FORMATS.find((f) => f.id === o.format)!;
  status(`Writing ${info.label}…`);
  let bytes: Uint8Array;
  try {
    bytes = await encodeDocument(doc, o);
  } catch (e) {
    useDialogs.getState().showAlert(`Could not export as ${info.label}`, (e as Error).message || String(e));
    status('');
    return false;
  }
  const saved = await saveBytes(`${baseName(doc.name)}.${o.format}`, bytes, info.mime);
  status(saved ? `Exported ${fileName(saved)} (${sizeText(bytes.length)})` : 'Export cancelled.');
  return !!saved;
}
