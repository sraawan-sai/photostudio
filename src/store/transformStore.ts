/**
 * The Free Transform in progress (at most one). The canvas draws and edits it;
 * the options bar shows its numbers; Enter/Esc commit or cancel it.
 */
import { create } from 'zustand';
import { docCommands, getDocument, layerContentBounds, layerGroups, xform, type TransformState, type LayerPixels } from '@engine/index';
import { useInfo } from './infoStore';
import { useView } from './viewStore';

/** layerIds: the selected layers and those linked to them, all transformed together. */
interface TransformSession { docId: string; layerIds: string[]; state: TransformState }

interface TransformStore {
  session: TransformSession | null;
  /** Start transforming the selected (and linked) layers. Returns a reason when it can't. */
  begin(docId: string): string | null;
  update(state: TransformState): void;
  commit(): void;
  cancel(): void;
}

export const useTransform = create<TransformStore>((set, get) => ({
  session: null,
  begin(docId) {
    if (get().session) get().commit();
    const doc = getDocument(docId);
    if (!doc || !doc.activeLayerId) return 'There is no layer to transform.';
    const layers = layerGroups.movingLayers(doc);
    if (!layers.length) return 'There is no layer to transform.';
    for (const layer of layers) {
      if (doc.isLayerLocked(layer)) return `"${layer.name}" is locked. Unlock it in the Layers panel to transform it.`;
      if (!doc.isLayerShown(layer)) return `"${layer.name}" is hidden. Show it to transform it.`;
    }
    // one box around everything that is being transformed
    let bounds: { x: number; y: number; width: number; height: number } | null = null;
    for (const layer of layers) {
      const b = layerContentBounds(layer);
      if (!b) continue;
      if (!bounds) { bounds = b; continue; }
      const x0 = Math.min(bounds.x, b.x), y0 = Math.min(bounds.y, b.y);
      const x1 = Math.max(bounds.x + bounds.width, b.x + b.width), y1 = Math.max(bounds.y + bounds.height, b.y + b.height);
      bounds = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    }
    if (!bounds) return layers.length > 1 ? 'The selected layers are empty: there is nothing to transform.' : `"${layers[0]!.name}" is empty: there is nothing to transform.`;
    set({ session: { docId, layerIds: layers.map((l) => l.id), state: xform.initialTransform(bounds) } });
    useView.getState().redraw();
    return null;
  },
  update(state) {
    const s = get().session;
    if (!s) return;
    set({ session: { ...s, state } });
    useView.getState().redraw();
  },
  commit() {
    const s = get().session;
    if (!s) return;
    set({ session: null });
    const doc = getDocument(s.docId);
    const layers = doc ? s.layerIds.map((id) => doc.getLayer(id)).filter((l) => !!l) : [];
    if (doc && layers.length && !xform.isIdentity(s.state)) {
      try {
        if (layers.length === 1) docCommands.setLayerPixels(doc, layers[0]!.id, xform.renderTransform(layers[0]!, s.state), 'Free Transform');
        else {
          const next = new Map<string, LayerPixels>();
          for (const l of layers) next.set(l.id, xform.renderTransform(l, s.state));
          layerGroups.setLayersPixels(doc, next, 'Free Transform');
        }
      } catch (e) {
        useInfo.getState().set({ message: `Free Transform: ${(e as Error).message}` });
      }
    }
    useView.getState().redraw();
  },
  cancel() {
    if (!get().session) return;
    set({ session: null });
    useView.getState().redraw();
  },
}));
