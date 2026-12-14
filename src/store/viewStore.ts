import { create } from 'zustand';
import type { Unit } from '@engine/index';
import { load, save } from './persist';

export interface ViewPrefs {
  showRulers: boolean;
  showGrid: boolean;
  showGuides: boolean;
  showPixelGrid: boolean;
  snap: boolean;
  snapToGuides: boolean;
  snapToGrid: boolean;
  snapToBounds: boolean;
  units: Unit;
  gridSize: number;
  gridSubdivisions: number;
  gridColor: string;
  guideColor: string;
}

const DEFAULTS: ViewPrefs = {
  showRulers: true, showGrid: false, showGuides: true, showPixelGrid: true,
  snap: true, snapToGuides: true, snapToGrid: true, snapToBounds: true,
  units: 'px', gridSize: 100, gridSubdivisions: 4, gridColor: '#8a8a8a', guideColor: '#00c8ff',
};

interface ViewState extends ViewPrefs {
  /** bump to force canvas redraw for view-only changes */
  tick: number;
  setPref<K extends keyof ViewPrefs>(k: K, v: ViewPrefs[K]): void;
  toggle(k: 'showRulers' | 'showGrid' | 'showGuides' | 'showPixelGrid' | 'snap'): void;
  redraw(): void;
}

export const useView = create<ViewState>((set, get) => ({
  ...load('view', DEFAULTS),
  tick: 0,
  setPref(k, v) { set({ [k]: v } as Partial<ViewState>); persist(get()); },
  toggle(k) { set((s) => ({ [k]: !s[k] }) as Partial<ViewState>); persist(get()); },
  redraw: () => set((s) => ({ tick: s.tick + 1 })),
}));

function persist(s: ViewState) {
  const { tick: _t, setPref: _a, toggle: _b, redraw: _c, ...prefs } = s;
  save('view', prefs);
}
