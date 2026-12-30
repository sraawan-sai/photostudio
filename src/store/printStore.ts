/**
 * Print Layout workspace state. Holds only the serialisable layout + UI state;
 * decoded bitmaps live in app/printImages.ts.
 */
import { create } from 'zustand';
import {
  createA4Layout, frameRects, withFrameCount, setMode, setImageSizeMm, alignImage, panImage, zoomImage,
  type PrintLayout, type Frame, type FitMode, type HAlign, type VAlign, type PlacedImage, type RectMm,
} from '@engine/index';
import { load, save } from './persist';

export type AppMode = 'edit' | 'print';

interface PrintState {
  mode: AppMode;
  layout: PrintLayout;
  selected: number;
  /** bump to redraw the page view */
  tick: number;
  preview: boolean;
  setMode(m: AppMode): void;
  patchLayout(p: Partial<PrintLayout>): void;
  /** replace the whole layout as it is (opening a saved layout) */
  setLayout(l: PrintLayout): void;
  select(i: number): void;
  setFrame(i: number, f: Frame): void;
  editFrame(i: number, fn: (f: Frame, rect: RectMm) => Frame): void;
  placeImage(i: number, img: PlacedImage): void;
  removeImage(i: number): void;
  /** swap the selected frame's image with the next frame's */
  swap(): void;
  fitMode(i: number, m: FitMode): void;
  sizeMm(i: number, dim: 'w' | 'h', v: number): void;
  align(i: number, h?: HAlign, v?: VAlign): void;
  pan(i: number, dx: number, dy: number): void;
  zoom(i: number, factor: number, ax: number, ay: number): void;
  reset(): void;
  setPreview(v: boolean): void;
}

function persistable(l: PrintLayout): PrintLayout {
  // images are session-only; keep the page setup
  return { ...l, frames: l.frames.map((f) => ({ ...f, image: null, crop: null })) };
}

export const usePrint = create<PrintState>((set, get) => {
  const stored = load<{ layout: PrintLayout }>('print', { layout: createA4Layout() }).layout;
  const commit = (layout: PrintLayout) => { set((s) => ({ layout, tick: s.tick + 1 })); save('print', { layout: persistable(layout) }); };
  const frameOp = (i: number, fn: (f: Frame, r: RectMm) => Frame) => {
    const l = get().layout;
    const rect = frameRects(l)[i];
    if (!rect || !l.frames[i]) return;
    const frames = [...l.frames];
    frames[i] = fn(frames[i]!, rect);
    commit({ ...l, frames });
  };
  return {
    mode: 'edit',
    layout: withFrameCount({ ...createA4Layout(), ...stored, frames: [] }),
    selected: 0,
    tick: 0,
    preview: false,
    setMode: (mode) => set({ mode }),
    patchLayout(p) {
      const l = get().layout;
      const next = withFrameCount({ ...l, ...p });
      // geometry changed → crop rectangles are no longer meaningful; fall back to the frame's alignment
      const geom = ['orientation', 'split', 'ratio', 'gap', 'margins', 'paper', 'count'].some((k) => k in p);
      if (geom) next.frames = next.frames.map((f) => (f.mode === 'crop' ? { ...f, mode: 'fill' as const, crop: null } : f));
      if (get().selected >= next.frames.length) set({ selected: 0 });
      commit(next);
    },
    setLayout(l) { set({ selected: 0 }); commit(withFrameCount(l)); },
    select: (selected) => set({ selected }),
    setFrame: (i, f) => frameOp(i, () => f),
    editFrame: frameOp,
    placeImage: (i, img) => frameOp(i, (f) => ({ ...f, image: img, crop: null, mode: f.mode === 'crop' ? 'fill' : f.mode })),
    removeImage: (i) => frameOp(i, (f) => ({ ...f, image: null, crop: null, mode: f.mode === 'crop' ? 'fill' : f.mode })),
    swap() {
      const l = get().layout, i = get().selected, j = (i + 1) % l.frames.length;
      const a = l.frames[i]!, b = l.frames[j]!;
      const strip = (f: Frame) => ({ ...f, crop: null, mode: f.mode === 'crop' ? ('fill' as const) : f.mode });
      const frames = [...l.frames];
      frames[i] = { ...strip(b), id: a.id }; frames[j] = { ...strip(a), id: b.id };
      commit({ ...l, frames });
    },
    fitMode: (i, m) => frameOp(i, (f, r) => setMode(f, r, m)),
    sizeMm: (i, dim, v) => frameOp(i, (f, r) => setImageSizeMm(f, r, dim, v)),
    align: (i, h, v) => frameOp(i, (f, r) => alignImage(f, r, h, v)),
    pan: (i, dx, dy) => frameOp(i, (f, r) => panImage(f, r, dx, dy)),
    zoom: (i, k, ax, ay) => frameOp(i, (f, r) => zoomImage(f, r, k, ax, ay)),
    reset() { const keep = get().layout.frames; commit({ ...createA4Layout('portrait', 'horizontal', get().layout.count), frames: keep.map((f) => ({ ...f, mode: 'fill' as const, crop: null, hAlign: 'center' as const, vAlign: 'middle' as const })) }); },
    setPreview: (preview) => set({ preview }),
  };
});
