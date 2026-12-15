/**
 * The Free Transform in progress (at most one). The canvas draws and edits it;
 * the options bar shows its numbers; Enter/Esc commit or cancel it.
 */
import { create } from 'zustand';
import { docCommands, getDocument, layerContentBounds, xform, type TransformState } from '@engine/index';
import { useInfo } from './infoStore';
import { useView } from './viewStore';

interface TransformSession { docId: string; layerId: string; state: TransformState }

interface TransformStore {
  session: TransformSession | null;
  /** Start transforming the document's active layer. Returns a reason when it can't. */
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
    const layer = doc?.layers.find((l) => l.id === doc.activeLayerId);
    if (!doc || !layer) return 'There is no layer to transform.';
    if (layer.locked) return `"${layer.name}" is locked. Unlock it in the Layers panel to transform it.`;
    if (!layer.visible) return `"${layer.name}" is hidden. Show it to transform it.`;
    const bounds = layerContentBounds(layer);
    if (!bounds) return `"${layer.name}" is empty: there is nothing to transform.`;
    set({ session: { docId, layerId: layer.id, state: xform.initialTransform(bounds) } });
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
    const doc = getDocument(s.docId), layer = doc?.getLayer(s.layerId);
    if (doc && layer && !xform.isIdentity(s.state)) {
      try {
        docCommands.setLayerPixels(doc, layer.id, xform.renderTransform(layer, s.state), 'Free Transform');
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
