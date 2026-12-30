/**
 * State shared between the canvas and the options bar / Info panel for the Phase 3
 * tools that keep something on screen between clicks: the Crop box, Color Sampler
 * points and the Ruler line.
 */
import { create } from 'zustand';
import { getDocument, imageOps, type CropBox } from '@engine/index';
import { useInfo } from './infoStore';
import { useView } from './viewStore';
import { bgColor } from '../app/editCommands';

export type Pt = { x: number; y: number };

/** Crop aspect presets (width : height). 'free' = any; 'original' = the canvas's own ratio. */
export const CROP_RATIOS: { id: string; label: string; w: number; h: number }[] = [
  { id: 'free', label: 'Ratio (free)', w: 0, h: 0 },
  { id: 'original', label: 'Original Ratio', w: 0, h: 0 },
  { id: '1:1', label: '1 : 1 (Square)', w: 1, h: 1 },
  { id: '4:5', label: '4 : 5 (8 : 10)', w: 4, h: 5 },
  { id: '5:7', label: '5 : 7', w: 5, h: 7 },
  { id: '2:3', label: '2 : 3 (4 : 6)', w: 2, h: 3 },
  { id: '3:4', label: '3 : 4', w: 3, h: 4 },
  { id: '16:9', label: '16 : 9', w: 16, h: 9 },
  { id: 'a4', label: 'A4 portrait (210 × 297)', w: 210, h: 297 },
  { id: 'a4l', label: 'A4 landscape (297 × 210)', w: 297, h: 210 },
];

/** Aspect ratio (w / h) the crop box is held to, or 0 for free. */
export function cropAspect(ratio: string, doc: { width: number; height: number }, swapped: boolean): number {
  if (ratio === 'free') return 0;
  const p = CROP_RATIOS.find((r) => r.id === ratio);
  const a = ratio === 'original' || !p ? doc.width / doc.height : p.w / p.h;
  return swapped ? 1 / a : a;
}

interface CropSession { docId: string; box: CropBox; /** still the untouched whole-canvas box: a drag draws a new one */ fresh: boolean }

interface CropStore {
  session: CropSession | null;
  ratio: string;
  /** portrait/landscape swap of the ratio */
  swapped: boolean;
  /** Straighten mode: the next drag draws a line that becomes horizontal (or vertical) */
  straighten: boolean;
  begin(docId: string): void;
  update(box: CropBox, fresh?: boolean): void;
  commit(): void;
  cancel(): void;
  set(p: Partial<Pick<CropStore, 'ratio' | 'swapped' | 'straighten'>>): void;
}

export const useCrop = create<CropStore>((set, get) => ({
  session: null,
  ratio: 'free',
  swapped: false,
  straighten: false,
  begin(docId) {
    const doc = getDocument(docId);
    if (!doc) return;
    set({ session: { docId, box: imageOps.fullCropBox(doc), fresh: true }, straighten: false });
    useView.getState().redraw();
  },
  update(box, fresh = false) {
    const s = get().session;
    if (!s) return;
    set({ session: { ...s, box, fresh } });
    useView.getState().redraw();
  },
  commit() {
    const s = get().session;
    if (!s) return;
    const doc = getDocument(s.docId);
    if (!doc) { set({ session: null }); return; }
    try {
      imageOps.cropBox(doc, s.box, bgColor());
      useInfo.getState().set({ message: `Cropped to ${doc.width} × ${doc.height} px` });
    } catch (e) {
      useInfo.getState().set({ message: (e as Error).message });
    }
    // a fresh box over the new canvas, ready for another crop
    set({ session: { docId: s.docId, box: imageOps.fullCropBox(doc), fresh: true }, straighten: false });
    useView.getState().redraw();
  },
  cancel() {
    const s = get().session;
    if (!s) return;
    const doc = getDocument(s.docId);
    set({ session: doc ? { docId: s.docId, box: imageOps.fullCropBox(doc), fresh: true } : null, straighten: false });
    useView.getState().redraw();
  },
  set(p) { set(p); useView.getState().redraw(); },
}));

/** End the crop session without cropping (switching tools or documents). */
export function endCrop(): void { useCrop.setState({ session: null, straighten: false }); }

// ---------------------------------------------------------------- Color Sampler

/** Up to 10 colour readouts per document, as in Photoshop. */
export const MAX_SAMPLERS = 10;

interface SamplerStore {
  byDoc: Record<string, Pt[]>;
  add(docId: string, p: Pt): boolean;
  move(docId: string, i: number, p: Pt): void;
  remove(docId: string, i: number): void;
  clear(docId: string): void;
}

export const useSamplers = create<SamplerStore>((set, get) => ({
  byDoc: {},
  add(docId, p) {
    const list = get().byDoc[docId] ?? [];
    if (list.length >= MAX_SAMPLERS) return false;
    set({ byDoc: { ...get().byDoc, [docId]: [...list, p] } });
    useView.getState().redraw();
    return true;
  },
  move(docId, i, p) {
    const list = (get().byDoc[docId] ?? []).slice();
    if (!list[i]) return;
    list[i] = p;
    set({ byDoc: { ...get().byDoc, [docId]: list } });
    useView.getState().redraw();
  },
  remove(docId, i) {
    set({ byDoc: { ...get().byDoc, [docId]: (get().byDoc[docId] ?? []).filter((_, k) => k !== i) } });
    useView.getState().redraw();
  },
  clear(docId) { set({ byDoc: { ...get().byDoc, [docId]: [] } }); useView.getState().redraw(); },
}));

// ---------------------------------------------------------------- Ruler

export interface RulerLine { a: Pt; b: Pt }

/** Distance and angle of a ruler line (angle counter-clockwise from the +x axis, as Photoshop shows it). */
export function measureLine(l: RulerLine): { w: number; h: number; length: number; angle: number } {
  const w = l.b.x - l.a.x, h = l.b.y - l.a.y;
  return { w, h, length: Math.hypot(w, h), angle: (Math.atan2(-h, w) * 180) / Math.PI };
}

/**
 * Crop-box angle that straightens the image along a drawn line: the box is tilted with the line,
 * so cropping turns the line level (or upright, when it is closer to vertical). Degrees clockwise.
 */
export function straightenAngle(l: RulerLine): number {
  const a = (Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x) * 180) / Math.PI; // clockwise from +x
  let r = a;
  // fold into −45..45 so a nearly vertical line is made vertical, not turned on its side
  r = ((r % 90) + 90) % 90;
  if (r > 45) r -= 90;
  return r;
}

interface RulerStore {
  byDoc: Record<string, RulerLine | null>;
  set(docId: string, l: RulerLine | null): void;
}

export const useRuler = create<RulerStore>((set, get) => ({
  byDoc: {},
  set(docId, l) { set({ byDoc: { ...get().byDoc, [docId]: l } }); useView.getState().redraw(); },
}));

// ---------------------------------------------------------------- keys for canvas tools

/**
 * Tools with a multi-step interaction (Polygonal Lasso) take Enter / Esc / Backspace while
 * they are in the middle of something. Handlers return true when they used the key.
 */
export const canvasKeyHandlers = new Set<(acc: string) => boolean>();
