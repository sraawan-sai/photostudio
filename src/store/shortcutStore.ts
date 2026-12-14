import { create } from 'zustand';
import { normalizeAccelerator, type Keymap } from '@engine/index';
import { load, save } from './persist';

interface ShortcutState {
  overrides: Keymap;
  bind(commandId: string, accelerator: string): void;
  resetOne(commandId: string): void;
  resetAll(): void;
}

export const useShortcuts = create<ShortcutState>((set, get) => ({
  overrides: load<{ overrides: Keymap }>('shortcuts', { overrides: {} }).overrides,
  bind(id, acc) {
    const overrides = { ...get().overrides, [id]: acc ? normalizeAccelerator(acc) : '' };
    set({ overrides }); save('shortcuts', { overrides });
  },
  resetOne(id) {
    const overrides = { ...get().overrides }; delete overrides[id];
    set({ overrides }); save('shortcuts', { overrides });
  },
  resetAll() { set({ overrides: {} }); save('shortcuts', { overrides: {} }); },
}));
