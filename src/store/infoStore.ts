/** High-frequency pointer readouts (kept separate so only Info/status re-render). */
import { create } from 'zustand';
export interface InfoState {
  docX: number | null; docY: number | null;
  rgba: [number, number, number, number] | null;
  message: string;
  set(v: Partial<Omit<InfoState, 'set'>>): void;
}
export const useInfo = create<InfoState>((set) => ({ docX: null, docY: null, rgba: null, message: '', set: (v) => set(v) }));
