/**
 * Print Layout workspace state. Holds only the serialisable layout + UI state;
 * decoded bitmaps live in app/printImages.ts.
 */
import { create } from 'zustand';
import {
  createA4Layout, frameRects, setMode, setImageSizeMm, alignImage, panImage, zoomImage,
  type PrintLayout, type Frame, type FitMode, type HAlign, type VAlign, type PlacedImage, type RectMm,
} from '@engine/index';
import { load, save } from './persist';

export type AppMode = 'edit' | 'print';

interface PrintState {
  mode: AppMode;
  layout: PrintLayout;
  selected: 0 | 1;
  /** bump to redraw the page view */
  tick: number;
  preview: boolean;
  setMode(m: AppMode): void;
  patchLayout(p: Partial<PrintLayout>): void;
  select(i: 0 | 1): void;
  setFrame(i: 0 | 1, f: Frame): void;
  editFrame(i: 0 | 1, fn: (f: Frame, rect: RectMm) => Frame): void;
  placeImage(i: 0 | 1, img: PlacedImage): void;
  removeImage(i: 0 | 1): void;
  swap(): void;
  fitMode(i: 0 | 1, m: FitMode): void;
  sizeMm(i: 0 | 1, dim: 'w' | 'h', v: number): void;
  align(i: 0 | 1, h?: HAlign, v?: VAlign): void;
  pan(i: 0 | 1, dx: number, dy: number): void;
  zoom(i: 0 | 1, factor: number, ax: number, ay: number): void;
  reset(): void;
  setPreview(v: boolean): void;
}

function persistable(l: PrintLayout): PrintLayout {
  // images are session-only; keep the page setup
  return { ...l, frames: l.frames.map((f) => ({ ...f, image: null, crop: null })) as [Frame, Frame] };
}

export const usePrint = create<PrintState>((set, get) => {
  const stored = load<{ layout: PrintLayout }>('print', { layout: createA4Layout() }).layout;
  const commit = (layout: PrintLayout) => { set((s) => ({ layout, tick: s.tick + 1 })); save('print', { layout: persistable(layout) }); };
  const frameOp = (i: 0 | 1, fn: (f: Frame, r: RectMm) => Frame) => {
    const l = get().layout;
    const rect = frameRects(l)[i];
    const frames = [...l.frames] as [Frame, Frame];
    frames[i] = fn(frames[i], rect);
    commit({ ...l, frames });
  };
  return {
    mode: 'edit',
    layout: { ...createA4Layout(), ...stored, frames: createA4Layout().frames },
    selected: 0,
    tick: 0,
    preview: false,
    setMode: (mode) => set({ mode }),
    patchLayout(p) {
      const l = get().layout;
      const next = { ...l, ...p };
      // geometry changed → crop rectangles are no longer meaningful; fall back to the frame's alignment
      const geom = ['orientation', 'split', 'ratio', 'gap', 'margins', 'paper'].some((k) => k in p);
      if (geom) next.frames = next.frames.map((f) => (f.mode === 'crop' ? { ...f, mode: 'fill', crop: null } : f)) as [Frame, Frame];
      commit(next);
    },
    select: (selected) => set({ selected }),
    setFrame: (i, f) => frameOp(i, () => f),
    editFrame: frameOp,
    placeImage: (i, img) => frameOp(i, (f) => ({ ...f, image: img, crop: null, mode: f.mode === 'crop' ? 'fill' : f.mode })),
    removeImage: (i) => frameOp(i, (f) => ({ ...f, image: null, crop: null, mode: f.mode === 'crop' ? 'fill' : f.mode })),
    swap() {
      const l = get().layout;
      const [a, b] = l.frames;
      const strip = (f: Frame) => ({ ...f, crop: null, mode: f.mode === 'crop' ? ('fill' as const) : f.mode });
      commit({ ...l, frames: [{ ...strip(b), id: a.id }, { ...strip(a), id: b.id }] });
    },
    fitMode: (i, m) => frameOp(i, (f, r) => setMode(f, r, m)),
    sizeMm: (i, dim, v) => frameOp(i, (f, r) => setImageSizeMm(f, r, dim, v)),
    align: (i, h, v) => frameOp(i, (f, r) => alignImage(f, r, h, v)),
    pan: (i, dx, dy) => frameOp(i, (f, r) => panImage(f, r, dx, dy)),
    zoom: (i, k, ax, ay) => frameOp(i, (f, r) => zoomImage(f, r, k, ax, ay)),
    reset() { const keep = get().layout.frames; commit({ ...createA4Layout(), frames: keep.map((f) => ({ ...f, mode: 'fill', crop: null, hAlign: 'center', vAlign: 'middle' })) as [Frame, Frame] }); },
    setPreview: (preview) => set({ preview }),
  };
});
