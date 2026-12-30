/**
 * Keeping work across restarts.
 * - Restart & Update saves every open document (with unsaved changes, undo excepted) and the
 *   print layout, then the next start reopens them exactly as they were.
 * - The A4 Print Layout, pictures included, is kept in the app-data folder while you work, so it
 *   survives closing the app, updates and crashes.
 * - File › Save Layout / opening a layout file: a layout you can come back to and change.
 */
import { getDocument } from '@engine/index';
import { writePstudio, readPstudio } from '@engine/file/pstudio';
import { writeLayoutFile, readLayoutFile, type LayoutImage } from '@engine/file/layoutFile';
import type { PrintLayout } from '@engine/print/layout';
import { useDocuments } from '../store/documentStore';
import { usePrint } from '../store/printStore';
import { useInfo } from '../store/infoStore';
import { useDialogs } from '../store/dialogStore';
import { getPrintSource, loadPrintImage } from './printImages';
import { desktop, saveBytes } from './platform';

const status = (m: string) => useInfo.getState().set({ message: m });

// ---------------------------------------------------------------------------------------------
// Print layout files

async function layoutImages(l: PrintLayout): Promise<LayoutImage[]> {
  const out: LayoutImage[] = [];
  const seen = new Set<string>();
  for (const f of l.frames) {
    const img = f.image;
    if (!img || seen.has(img.imageId)) continue;
    seen.add(img.imageId);
    const blob = getPrintSource(img.imageId);
    if (blob) out.push({ imageId: img.imageId, name: img.name, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  return out;
}

export async function layoutBytes(l: PrintLayout = usePrint.getState().layout): Promise<Uint8Array> {
  return writeLayoutFile(l, await layoutImages(l));
}

/** Put a saved layout back into the Print Layout workspace (pictures reloaded from the file). */
export async function applyLayoutBytes(bytes: Uint8Array): Promise<number> {
  const { layout, images } = readLayoutFile(bytes);
  const ids = new Map<string, Awaited<ReturnType<typeof loadPrintImage>>>();
  for (const i of images) {
    try { ids.set(i.imageId, await loadPrintImage(new Blob([i.data as unknown as BlobPart], { type: i.type }), i.name)); } catch { /* unreadable picture: frame left empty */ }
  }
  const frames = layout.frames.map((f) => {
    const img = f.image ? ids.get(f.image.imageId) : undefined;
    return img ? { ...f, image: img } : { ...f, image: null, crop: null, mode: f.mode === 'crop' ? ('fill' as const) : f.mode };
  });
  usePrint.getState().setLayout({ ...layout, frames });
  return frames.filter((f) => f.image).length;
}

/** File › Save Layout…: the A4 layout with its original pictures, to reopen and change later. */
export async function saveLayoutAs(): Promise<void> {
  const l = usePrint.getState().layout;
  const bytes = await layoutBytes(l);
  const saved = await saveBytes(`PhotoStudio-${l.paper}-layout.pss`, bytes, 'application/x-photostudio');
  status(saved ? `Saved layout ${saved.split(/[\\/]/).pop()} (${l.frames.filter((f) => f.image).length} pictures). Open it with File › Open to change it.` : 'Save cancelled.');
}

export async function openLayoutFile(name: string, bytes: Uint8Array): Promise<void> {
  try {
    const n = await applyLayoutBytes(bytes);
    usePrint.getState().setMode('print');
    status(`Opened layout ${name} (${n} picture${n === 1 ? '' : 's'})`);
  } catch (e) {
    useDialogs.getState().showAlert('Could not open layout', `${name}: ${(e as Error).message}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The print layout is kept while you work

let layoutTimer: ReturnType<typeof setTimeout> | undefined;
let layoutReady = false;

async function persistLayoutNow(): Promise<void> {
  if (!desktop?.session) return;
  const l = usePrint.getState().layout;
  const has = l.frames.some((f) => f.image);
  await desktop.session.saveLayout(has ? await layoutBytes(l) : new Uint8Array(0));
}

/** Restore the last print layout (with pictures) and keep it saved as it changes. */
export async function keepPrintLayout(): Promise<void> {
  if (!desktop?.session) return;
  try {
    const bytes = await desktop.session.loadLayout();
    if (bytes?.length) await applyLayoutBytes(bytes);
  } catch { /* a damaged copy is ignored; the page setup is still restored */ }
  layoutReady = true;
  let lastImages = '';
  let lastLayout = usePrint.getState().layout;
  usePrint.subscribe((s) => {
    if (!layoutReady || s.layout === lastLayout) return;
    lastLayout = s.layout;
    const imgs = s.layout.frames.map((f) => f.image?.imageId ?? '').join(',');
    // pictures added or removed: save soon; only settings changed: save a little later
    const delay = imgs !== lastImages ? 300 : 1500;
    lastImages = imgs;
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => void persistLayoutNow().catch(() => undefined), delay);
  });
}

// ---------------------------------------------------------------------------------------------
// Restart & Update

interface SessionManifest {
  version: 1;
  active: number;
  docs: { file: string; name: string; filePath: string | null; dirty: boolean }[];
}

/** Save every open document and the layout so the next start can reopen them. */
export async function saveSessionForRestart(): Promise<boolean> {
  if (!desktop?.session) return false;
  const st = useDocuments.getState();
  const files: { name: string; data: Uint8Array }[] = [];
  const manifest: SessionManifest = { version: 1, active: 0, docs: [] };
  let i = 0;
  for (const meta of st.docs) {
    const doc = getDocument(meta.id);
    if (!doc) continue;
    status(`Keeping ${doc.name} for after the update…`);
    const file = `doc-${++i}.pstudio`;
    files.push({ name: file, data: await writePstudio(doc, { preview: false }) });
    if (meta.id === st.activeId) manifest.active = manifest.docs.length;
    manifest.docs.push({ file, name: doc.name, filePath: doc.filePath, dirty: doc.dirty });
  }
  files.push({ name: 'session.json', data: new TextEncoder().encode(JSON.stringify(manifest)) });
  clearTimeout(layoutTimer);
  await persistLayoutNow();
  return desktop.session.save(files);
}

/** Reopen what was open before Restart & Update. */
export async function restoreSession(): Promise<void> {
  if (!desktop?.session) return;
  const files = await desktop.session.take();
  const json = files.find((f) => f.name === 'session.json');
  if (!json) return;
  let m: SessionManifest;
  try { m = JSON.parse(new TextDecoder().decode(json.data)) as SessionManifest; } catch { return; }
  const opened: string[] = [];
  for (const d of m.docs) {
    const f = files.find((x) => x.name === d.file);
    if (!f) continue;
    const { doc } = await readPstudio(f.data, d.name);
    if (!doc) continue;
    doc.filePath = d.filePath;
    doc.dirty = d.dirty;
    useDocuments.getState().addExisting(doc);
    opened.push(doc.id);
  }
  const active = opened[m.active];
  if (active) useDocuments.getState().setActive(active);
  if (opened.length) status(`Updated. Reopened ${opened.length} document${opened.length === 1 ? '' : 's'} as you left ${opened.length === 1 ? 'it' : 'them'}.`);
}
