/**
 * Handlers for the Edit, Image, Layer and Select menu commands that work on pixels:
 * clipboard, fill/clear, crop/trim/rotate, merging and selections.
 */
import { imageOps, selections, paint, docCommands, layerGroups, type PSDocument, type LayerPixels, type RGBA, type Rotation, type Selection } from '@engine/index';
import { activeDocument } from '../store/documentStore';
import { useTools } from '../store/toolStore';
import { useDialogs } from '../store/dialogStore';
import { useInfo } from '../store/infoStore';
import { useTransform } from '../store/transformStore';
import { decodeImage } from './platform';

const status = (m: string) => useInfo.getState().set({ message: m });
const alert = (title: string, body: string) => useDialogs.getState().showAlert(title, body);
const rgba = (c: { r: number; g: number; b: number }): RGBA => ({ ...c, a: 255 });
export const fgColor = () => rgba(useTools.getState().foreground);
export const bgColor = () => rgba(useTools.getState().background);

/** The document and active layer, or null after telling the user why not. */
function target(action: string, opts: { editable?: boolean } = {}) {
  const doc = activeDocument();
  if (!doc) return null;
  if (useTransform.getState().session) { status('Apply or cancel Free Transform first (Enter / Esc).'); return null; }
  const layer = doc.layers.find((l) => l.id === doc.activeLayerId);
  if (!layer) { status(`${action}: no layer is selected.`); return null; }
  if (opts.editable && doc.isLayerLocked(layer) && !imageOps.isBackground(doc, layer)) { alert(action, `Could not ${action.toLowerCase()} because "${layer.name}" is locked.`); return null; }
  if (opts.editable && !doc.isLayerShown(layer)) { alert(action, `Could not ${action.toLowerCase()} because "${layer.name}" is hidden.`); return null; }
  return { doc, layer };
}

// ---------------------------------------------------------------- clipboard

/** Our own copy keeps the position; the system clipboard gets a PNG for other apps. */
let clip: (LayerPixels & { at: number }) | null = null;

async function toPng(p: LayerPixels): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = p.width; c.height = p.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(p.pixels), p.width, p.height), 0, 0);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
}

async function writeClipboard(p: LayerPixels): Promise<void> {
  clip = { ...p, at: Date.now() };
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toPng(p) })]); } catch { /* app-only copy still works */ }
}

/** What Paste would insert: an image another app copied, or our own copy (with its position). */
async function readClipboard(): Promise<{ pixels: LayerPixels; positioned: boolean } | null> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (!type) continue;
      const img = await decodeImage(await item.getType(type));
      if (clip && clip.width === img.width && clip.height === img.height) return { pixels: clip, positioned: true };
      return { pixels: { x: 0, y: 0, width: img.width, height: img.height, pixels: img.data }, positioned: false };
    }
  } catch { /* no access or no image: fall back to our own copy */ }
  return clip ? { pixels: clip, positioned: true } : null;
}

export async function copy(merged = false): Promise<void> {
  const t = target(merged ? 'Copy Merged' : 'Copy');
  if (!t) return;
  const p = merged ? imageOps.copyMerged(t.doc) : imageOps.copyPixels(t.doc, t.layer);
  if (!p) { status(t.doc.selection ? 'The selected area is empty.' : 'The layer is empty.'); return; }
  await writeClipboard(p);
  status(`Copied ${p.width} × ${p.height} px.`);
}

export async function cut(): Promise<void> {
  const t = target('Cut', { editable: true });
  if (!t) return;
  if (!t.doc.selection) { status('Cut needs a selection (Ctrl+A selects all).'); return; }
  const p = imageOps.copyPixels(t.doc, t.layer);
  if (!p) { status('The selected area is empty.'); return; }
  await writeClipboard(p);
  imageOps.clearSelected(t.doc, t.layer, bgColor(), 'Cut');
}

/** Paste as a new layer: in place when it came from here, else centred on the selection or canvas. */
export async function paste(inPlace = false): Promise<void> {
  const doc = activeDocument();
  if (!doc) return;
  if (useTransform.getState().session) { status('Apply or cancel Free Transform first (Enter / Esc).'); return; }
  const c = await readClipboard();
  if (!c) { status('The clipboard has no image.'); return; }
  const p = c.pixels;
  let { x, y } = p;
  const onCanvas = x < doc.width && y < doc.height && x + p.width > 0 && y + p.height > 0;
  if (!(c.positioned && (inPlace || onCanvas))) {
    const r = doc.selection?.bounds ?? { x: 0, y: 0, width: doc.width, height: doc.height };
    x = Math.round(r.x + (r.width - p.width) / 2); y = Math.round(r.y + (r.height - p.height) / 2);
  }
  imageOps.addPixelsLayer(doc, imageOps.nextLayerName(doc), { ...p, x, y, pixels: p.pixels.slice() }, inPlace ? 'Paste in Place' : 'Paste');
}

/** Delete / Backspace: clear the selected pixels. */
export function clear(): void {
  const t = target('Clear', { editable: true });
  if (!t) return;
  if (!t.doc.selection) { status('Select an area first (or use Layer › Delete Layer).'); return; }
  imageOps.clearSelected(t.doc, t.layer, bgColor());
}

export function fill(color: RGBA, opacity = 1, preserveTransparency = false, label = 'Fill'): void {
  const t = target('Fill', { editable: true });
  if (t) imageOps.fillSelected(t.doc, t.layer, color, opacity, preserveTransparency, label);
}

// ---------------------------------------------------------------- layers

/** The group picked in the Layers panel, or the group the active layer is in. */
export function currentGroup(): string | null {
  const doc = activeDocument();
  if (!doc) return null;
  if (doc.activeGroupId && doc.getGroup(doc.activeGroupId)) return doc.activeGroupId;
  const l = doc.activeLayerId ? doc.getLayer(doc.activeLayerId) : undefined;
  return l?.groupId && doc.getGroup(l.groupId) ? l.groupId : null;
}

export function groupSelectedLayers(): void {
  const doc = activeDocument();
  if (!doc?.activeLayerId) return;
  const g = layerGroups.groupLayers(doc);
  if (g) status(`Grouped ${doc.groupLayers(g.id).length} layer${doc.groupLayers(g.id).length > 1 ? 's' : ''} into "${g.name}". Ctrl+Shift+G ungroups.`);
}

export function ungroupLayers(): void {
  const doc = activeDocument(), g = currentGroup();
  if (doc && g) layerGroups.ungroup(doc, g);
}

export function toggleLinkLayers(): void {
  const doc = activeDocument();
  if (!doc) return;
  const r = layerGroups.toggleLink(doc);
  status(r === 'linked' ? 'Linked: these layers now move and transform together.' : r === 'unlinked' ? 'Unlinked.' : 'Select two or more layers (Ctrl-click or Shift-click in the Layers panel) to link them.');
}

/** Delete the picked group, or the selected layers. */
export function deleteSelectedLayers(): void {
  const doc = activeDocument();
  if (!doc) return;
  if (doc.activeGroupId && doc.getGroup(doc.activeGroupId)) { if (!layerGroups.deleteGroup(doc, doc.activeGroupId)) status('A document keeps at least one layer.'); return; }
  const ids = doc.selectedLayers().map((l) => l.id);
  if (ids.length === 1) docCommands.deleteLayer(doc, ids[0]!);
  else if (!layerGroups.deleteLayers(doc, ids)) status('A document keeps at least one layer.');
}

export function duplicateOrViaCopy(dup: (d: PSDocument, id: string) => unknown): void {
  const doc = activeDocument();
  if (!doc?.activeLayerId) return;
  const selected = doc.selectedLayers();
  if (!doc.selection && selected.length > 1) { layerGroups.duplicateLayers(doc, selected.map((l) => l.id)); return; }
  if (!doc.selection) { dup(doc, doc.activeLayerId); return; }
  const err = imageOps.layerVia(doc, false, bgColor());
  if (err) alert('Layer via Copy', err);
}

export function layerViaCut(): void {
  const t = target('Layer via Cut', { editable: true });
  if (!t) return;
  if (!t.doc.selection) { status('Layer via Cut needs a selection.'); return; }
  const err = imageOps.layerVia(t.doc, true, bgColor());
  if (err) alert('Layer via Cut', err);
}

export function mergeDown(): void {
  const doc = activeDocument();
  const selected = doc?.selectedLayers() ?? [];
  if (doc && selected.length > 1) {
    const err = imageOps.mergeLayers(doc, selected.map((l) => l.id));
    if (err) alert('Merge Layers', err);
    return;
  }
  const t = target('Merge Down');
  if (!t) return;
  const err = imageOps.mergeDown(t.doc, t.layer.id);
  if (err) alert('Merge Down', err);
}

export function mergeVisible(): void {
  const doc = activeDocument();
  if (!doc) return;
  const err = imageOps.mergeVisible(doc);
  if (err) alert('Merge Visible', err);
}

export function flatten(): void {
  const doc = activeDocument();
  if (!doc) return;
  const hidden = doc.layers.filter((l) => !doc.isLayerShown(l)).length;
  imageOps.flatten(doc);
  status(hidden ? `Flattened. ${hidden} hidden layer${hidden > 1 ? 's were' : ' was'} discarded (Ctrl+Z to undo).` : 'Flattened.');
}

// ---------------------------------------------------------------- image

export function rotate(kind: Rotation): void {
  const doc = activeDocument();
  if (doc) imageOps.rotateCanvas(doc, kind);
}

export function cropToSelection(): void {
  const doc = activeDocument();
  if (!doc) return;
  if (!doc.selection) { status('Crop needs a selection: draw one with the Rectangular Marquee (M).'); return; }
  imageOps.crop(doc, doc.selection.bounds);
}

// ---------------------------------------------------------------- selections

export function setSelection(next: Selection | null, label: string): void {
  const doc = activeDocument();
  if (doc) imageOps.setSelection(doc, next, label);
}

export const selectAll = () => { const d = activeDocument(); if (d) setSelection(selections.selectAll(d.width, d.height), 'Select All'); };
export const deselect = () => { const d = activeDocument(); if (d?.selection) setSelection(null, 'Deselect'); };
export const reselect = () => { const d = activeDocument(); if (d?.lastSelection && d.lastSelection.width === d.width && d.lastSelection.height === d.height) setSelection(d.lastSelection, 'Reselect'); };
export const inverse = () => { const d = activeDocument(); if (d?.selection) setSelection(selections.invert(d.selection, d.width, d.height), 'Inverse'); };

export type ModifyKind = 'expand' | 'contract' | 'feather' | 'border';

export function modifySelection(kind: ModifyKind, amount: number): void {
  const d = activeDocument();
  if (!d?.selection) return;
  const s = d.selection;
  const next = kind === 'expand' ? selections.expand(s, amount)
    : kind === 'contract' ? selections.contract(s, amount)
    : kind === 'feather' ? selections.feather(s, amount)
    : selections.border(s, amount);
  if (!next) status(kind === 'contract' ? 'The selection disappeared: it is narrower than that.' : 'Nothing would be selected.');
  const label = { expand: 'Expand', contract: 'Contract', feather: 'Feather', border: 'Border' }[kind];
  setSelection(next, label);
}


/**
 * Edit › Stroke: a band of `width` px along the selection edge, inside it, centred on it or
 * outside it, painted with a colour.
 */
export function strokeSelection(width: number, color: RGBA, location: 'inside' | 'center' | 'outside', opacity: number): void {
  const t = target('Stroke', { editable: true });
  if (!t) return;
  const s = t.doc.selection;
  if (!s) { status('Stroke needs a selection.'); return; }
  const band = location === 'outside'
    ? (() => { const o = selections.expand(s, width); return o ? selections.combine(o, s.mask, s.width, s.height, 'subtract') : null; })()
    : location === 'inside'
      ? (() => { const i = selections.contract(s, width); return i ? selections.combine(s, i.mask, s.width, s.height, 'subtract') : s; })()
      : selections.border(s, width);
  if (!band) { status('Nothing to stroke.'); return; }
  // the band lies partly outside the selection: paint it without the selection clip
  const doc = t.doc, keep = doc.selection;
  doc.selection = null;
  try { paint.paintMask(doc, t.layer, band.mask, color, opacity, 'Stroke'); } finally { doc.selection = keep; }
}