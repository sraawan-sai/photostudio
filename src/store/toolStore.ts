import { create } from 'zustand';
import { getTool, toolsInGroup, toolsForKey, type ToolId, type RGB } from '@engine/index';
import { load, save } from './persist';

export interface BrushOptions { size: number; hardness: number; opacity: number; flow: number; smoothing: number; mode: string; presetId: string }
export interface TypeOptions {
  font: string; style: string; size: number; leading: number | 'auto'; tracking: number; kerning: 'metrics' | 'optical' | '0';
  baselineShift: number; color: string; align: 'left' | 'center' | 'right' | 'justify'; indentLeft: number; indentRight: number;
  spaceBefore: number; spaceAfter: number; antiAlias: 'none' | 'sharp' | 'crisp' | 'strong' | 'smooth'; hyphenate: boolean;
  fauxBold: boolean; fauxItalic: boolean; allCaps: boolean; underline: boolean; strike: boolean;
}

interface ToolState {
  active: ToolId;
  /** last used tool per toolbar group, so the slot shows it */
  groupSelection: Record<string, ToolId>;
  foreground: RGB;
  background: RGB;
  zoomScrubby: boolean;
  eyedropperSample: 'point' | '3x3' | '5x5';
  marquee: { feather: number; antiAlias: boolean; style: 'normal' | 'fixed-ratio' | 'fixed-size'; mode: 'new' | 'add' | 'subtract' | 'intersect'; ratioW: number; ratioH: number; sizeW: number; sizeH: number };
  brush: BrushOptions;
  type: TypeOptions;
  gradientId: string;
  shape: { fill: string; stroke: string; strokeWidth: number; radius: number; sides: number };
  tolerance: number;
  /** Paint Bucket / Magic Wand */
  fillOpts: { contiguous: boolean; antiAlias: boolean; allLayers: boolean; opacity: number };
  gradientOpts: { type: 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond'; reverse: boolean };
  /** Clone Stamp: Aligned keeps the source offset between strokes; Sample All Layers clones the visible image */
  cloneOpts: { aligned: boolean; allLayers: boolean };
  /** Move tool: click picks the topmost layer with pixels under the cursor */
  moveAutoSelect: boolean;
  setTool(id: ToolId): void;
  cycleByKey(key: string, shift: boolean): void;
  setForeground(c: RGB): void;
  setBackground(c: RGB): void;
  swapColors(): void;
  resetColors(): void;
  patch<K extends 'brush' | 'type' | 'marquee' | 'shape' | 'fillOpts' | 'gradientOpts' | 'cloneOpts'>(k: K, v: Partial<ToolState[K]>): void;
  set(v: Partial<Pick<ToolState, 'zoomScrubby' | 'eyedropperSample' | 'gradientId' | 'tolerance' | 'moveAutoSelect'>>): void;
}

export const useTools = create<ToolState>((set, get) => ({
  active: 'hand',
  groupSelection: {},
  foreground: { r: 0, g: 0, b: 0 },
  background: { r: 255, g: 255, b: 255 },
  zoomScrubby: true,
  eyedropperSample: 'point',
  marquee: { feather: 0, antiAlias: true, style: 'normal', mode: 'new', ratioW: 1, ratioH: 1, sizeW: 64, sizeH: 64 },
  brush: { size: 30, hardness: 100, opacity: 100, flow: 100, smoothing: 10, mode: 'normal', presetId: 'hard-round' },
  type: {
    font: 'Arial', style: 'Regular', size: 24, leading: 'auto', tracking: 0, kerning: 'metrics', baselineShift: 0,
    color: '#000000', align: 'left', indentLeft: 0, indentRight: 0, spaceBefore: 0, spaceAfter: 0, antiAlias: 'sharp',
    hyphenate: true, fauxBold: false, fauxItalic: false, allCaps: false, underline: false, strike: false,
  },
  gradientId: 'fg-bg',
  shape: { fill: '#3a7bd5', stroke: 'none', strokeWidth: 1, radius: 0, sides: 5 },
  tolerance: 32,
  fillOpts: { contiguous: true, antiAlias: true, allLayers: false, opacity: 100 },
  gradientOpts: { type: 'linear', reverse: false },
  cloneOpts: { aligned: true, allLayers: false },
  // on by default: clicking a picture with the Move tool picks its layer (Ctrl-click does the opposite)
  moveAutoSelect: load<{ on: boolean }>('moveAutoSelect', { on: true }).on,
  setTool(id) {
    const def = getTool(id);
    set((s) => ({ active: id, groupSelection: { ...s.groupSelection, [def.group]: id } }));
  },
  cycleByKey(key, shift) {
    const candidates = toolsForKey(key);
    if (candidates.length === 0) return;
    const { active, groupSelection } = get();
    const activeDef = getTool(active);
    const inSet = candidates.some((c) => c.id === active);
    if (shift && inSet) {
      const group = candidates.filter((c) => c.group === activeDef.group);
      const i = group.findIndex((c) => c.id === active);
      get().setTool(group[(i + 1) % group.length]!.id);
      return;
    }
    if (inSet) return;
    const first = candidates.find((c) => c.available) ?? candidates[0]!; // e.g. W picks Magic Wand while Object Selection is not built
    get().setTool(groupSelection[first.group] && toolsInGroup(first.group).some((t) => t.id === groupSelection[first.group] && t.key === key.toUpperCase())
      ? groupSelection[first.group]! : first.id);
  },
  setForeground: (c) => set({ foreground: c }),
  setBackground: (c) => set({ background: c }),
  swapColors: () => set((s) => ({ foreground: s.background, background: s.foreground })),
  resetColors: () => set({ foreground: { r: 0, g: 0, b: 0 }, background: { r: 255, g: 255, b: 255 } }),
  patch: (k, v) => set((s) => ({ [k]: { ...(s[k] as object), ...v } }) as Partial<ToolState>),
  set: (v) => { if (v.moveAutoSelect !== undefined) save('moveAutoSelect', { on: v.moveAutoSelect }); set(v); },
}));
