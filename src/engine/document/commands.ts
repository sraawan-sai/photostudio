/**
 * Undoable document operations. UI code calls these; they push Commands onto
 * the document's history so every change appears in the History panel.
 */
import type { PSDocument, Layer } from './Document';
import type { Guide } from './types';
import { uid } from '../util/id';

type LayerProps = Partial<Pick<Layer, 'name' | 'visible' | 'locked' | 'opacity' | 'blendMode'>>;

export function addLayer(doc: PSDocument, name?: string): Layer {
  const n = name ?? `Layer ${doc.layers.filter((l) => l.name.startsWith('Layer')).length + 1}`;
  const layer = doc.createRasterLayer(n);
  const prevActive = doc.activeLayerId;
  const activeIdx = doc.layers.findIndex((l) => l.id === prevActive);
  let insertAt = activeIdx >= 0 ? activeIdx + 1 : doc.layers.length;
  // a new layer joins the group it is created in (a picked group: at its top)
  const group = doc.getGroup(doc.activeGroupId) ?? doc.getGroup(doc.layers[activeIdx]?.groupId);
  if (group) {
    layer.groupId = group.id;
    const members = doc.groupLayers(group.id);
    if (doc.activeGroupId === group.id && members.length) insertAt = doc.layers.indexOf(members[members.length - 1]!) + 1;
  }
  doc.history.push({
    label: 'New Layer',
    bytes: layer.pixels.byteLength,
    do: () => {
      doc.layers.splice(insertAt, 0, layer);
      doc.activeLayerId = layer.id;
      doc.touch('layers', true);
    },
    undo: () => {
      doc.layers.splice(doc.layers.indexOf(layer), 1);
      doc.activeLayerId = prevActive;
      doc.touch('layers', true);
    },
  });
  return layer;
}

export function duplicateLayer(doc: PSDocument, id: string): Layer | null {
  const src = doc.getLayer(id);
  if (!src) return null;
  const { linkId: _link, ...rest } = src;
  const copy: Layer = { ...rest, id: uid('layer'), name: `${src.name} copy`, locked: false, pixels: src.pixels.slice(), revision: 0 };
  const idx = doc.layers.indexOf(src);
  const prevActive = doc.activeLayerId;
  doc.history.push({
    label: 'Duplicate Layer',
    bytes: copy.pixels.byteLength,
    do: () => { doc.layers.splice(idx + 1, 0, copy); doc.activeLayerId = copy.id; doc.touch('layers', true); },
    undo: () => { doc.layers.splice(doc.layers.indexOf(copy), 1); doc.activeLayerId = prevActive; doc.touch('layers', true); },
  });
  return copy;
}

export function deleteLayer(doc: PSDocument, id: string): boolean {
  if (doc.layers.length <= 1) return false; // a document always keeps one layer
  const layer = doc.getLayer(id);
  if (!layer) return false;
  const idx = doc.layers.indexOf(layer);
  const prevActive = doc.activeLayerId;
  doc.history.push({
    label: 'Delete Layer',
    bytes: layer.pixels.byteLength,
    do: () => {
      doc.layers.splice(idx, 1);
      if (doc.activeLayerId === id) doc.activeLayerId = doc.layers[Math.max(0, idx - 1)]!.id;
      doc.touch('layers', true);
    },
    undo: () => { doc.layers.splice(idx, 0, layer); doc.activeLayerId = prevActive; doc.touch('layers', true); },
  });
  return true;
}

export function setLayerProps(doc: PSDocument, id: string, props: LayerProps, label?: string): void {
  const layer = doc.getLayer(id);
  if (!layer) return;
  const before: LayerProps = {};
  for (const k of Object.keys(props) as (keyof LayerProps)[]) (before as any)[k] = layer[k];
  const apply = (p: LayerProps) => { Object.assign(layer, p); doc.touch('layers', true); };
  const autoLabel =
    'visible' in props ? (props.visible ? 'Show Layer' : 'Hide Layer')
    : 'name' in props ? 'Rename Layer'
    : 'opacity' in props ? 'Layer Opacity'
    : 'blendMode' in props ? 'Blending Change'
    : 'Layer Properties';
  doc.history.push({ label: label ?? autoLabel, do: () => apply(props), undo: () => apply(before) });
}

/** Move a layer to a new stack index (0 = bottom). */
export function moveLayer(doc: PSDocument, id: string, toIndex: number): void {
  const from = doc.layers.findIndex((l) => l.id === id);
  const to = Math.max(0, Math.min(doc.layers.length - 1, toIndex));
  if (from < 0 || from === to) return;
  const move = (a: number, b: number) => {
    const [l] = doc.layers.splice(a, 1);
    doc.layers.splice(b, 0, l!);
    doc.touch('layers', true);
  };
  doc.history.push({ label: 'Layer Order', do: () => move(from, to), undo: () => move(to, from) });
}

export function setActiveLayer(doc: PSDocument, id: string): void {
  if (!doc.getLayer(id)) return;
  doc.activeLayerId = id;
  doc.selectedLayerIds = [id];
  doc.activeGroupId = null;
  doc.touch('view');
}

export function addGuide(doc: PSDocument, orientation: Guide['orientation'], position: number): Guide {
  const g: Guide = { id: uid('guide'), orientation, position };
  doc.history.push({
    label: 'New Guide',
    do: () => { doc.guides.push(g); doc.touch('guides'); },
    undo: () => { doc.guides = doc.guides.filter((x) => x !== g); doc.touch('guides'); },
  });
  return g;
}

export function moveGuide(doc: PSDocument, id: string, from: number, to: number): void {
  const g = doc.guides.find((x) => x.id === id);
  if (!g || from === to) return;
  doc.history.push({
    label: 'Move Guide',
    do: () => { g.position = to; doc.touch('guides'); },
    undo: () => { g.position = from; doc.touch('guides'); },
  });
}

export function removeGuide(doc: PSDocument, id: string, restorePosition?: number): void {
  const g = doc.guides.find((x) => x.id === id);
  if (!g) return;
  const pos = restorePosition ?? g.position;
  doc.history.push({
    label: 'Delete Guide',
    do: () => { doc.guides = doc.guides.filter((x) => x !== g); doc.touch('guides'); },
    undo: () => { g.position = pos; doc.guides.push(g); doc.touch('guides'); },
  });
}

export function clearGuides(doc: PSDocument): void {
  if (doc.guides.length === 0) return;
  const prev = doc.guides.slice();
  doc.history.push({
    label: 'Clear Guides',
    do: () => { doc.guides = []; doc.touch('guides'); },
    undo: () => { doc.guides = prev.slice(); doc.touch('guides'); },
  });
}

/** Put decoded image pixels into a new layer the size of the image, centred on the canvas (used by Open/Place). */
export function placeImagePixels(doc: PSDocument, name: string, rgba: Uint8ClampedArray, w: number, h: number): Layer {
  const layer = doc.createRasterLayer(name, {
    x: Math.floor((doc.width - w) / 2), y: Math.floor((doc.height - h) / 2), width: w, height: h,
  });
  layer.pixels.set(rgba.subarray(0, w * h * 4));
  const prevActive = doc.activeLayerId;
  doc.history.push({
    label: 'Place',
    bytes: layer.pixels.byteLength,
    do: () => { doc.layers.push(layer); doc.activeLayerId = layer.id; doc.touch('layers', true); },
    undo: () => { doc.layers.splice(doc.layers.indexOf(layer), 1); doc.activeLayerId = prevActive; doc.touch('layers', true); },
  });
  return layer;
}

/** Move a layer by whole pixels. Nothing is resampled, and pixels pushed past the canvas edge are kept. */
export function translateLayer(doc: PSDocument, id: string, dx: number, dy: number, label = 'Move'): void {
  const layer = doc.getLayer(id);
  dx = Math.round(dx); dy = Math.round(dy);
  if (!layer || (dx === 0 && dy === 0)) return;
  const x0 = layer.x, y0 = layer.y;
  const set = (x: number, y: number) => { layer.x = x; layer.y = y; layer.revision += 1; doc.touch('layers', true); };
  doc.history.push({ label, do: () => set(x0 + dx, y0 + dy), undo: () => set(x0, y0) });
}

export interface LayerPixels { x: number; y: number; width: number; height: number; pixels: Uint8ClampedArray }

/** Replace a layer's pixel buffer and bounds in one undoable step (Free Transform and other resampling edits). */
export function setLayerPixels(doc: PSDocument, id: string, next: LayerPixels, label: string): void {
  const layer = doc.getLayer(id);
  if (!layer) return;
  const prev: LayerPixels = { x: layer.x, y: layer.y, width: layer.width, height: layer.height, pixels: layer.pixels };
  const apply = (p: LayerPixels) => {
    layer.x = p.x; layer.y = p.y; layer.width = p.width; layer.height = p.height; layer.pixels = p.pixels;
    doc.invalidate(layer.id);
  };
  doc.history.push({ label, bytes: prev.pixels.byteLength + next.pixels.byteLength, do: () => apply(next), undo: () => apply(prev) });
}