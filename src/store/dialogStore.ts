import { create } from 'zustand';
export type DialogId = 'new' | 'shortcuts' | 'preferences' | 'about' | 'status' | 'save-workspace' | 'new-guide'
  | 'image-size' | 'canvas-size' | 'trim' | 'fill' | 'modify-expand' | 'modify-contract' | 'modify-feather' | 'modify-border' | 'stroke' | 'doc-print' | 'export-as' | null;
/** A document with unsaved changes about to close: `then` closes it once the user has answered. */
export interface UnsavedAsk { docId: string; then: () => void }
interface DialogState { open: DialogId; alert: { title: string; body: string } | null; unsaved: UnsavedAsk | null; show(d: DialogId): void; close(): void; showAlert(title: string, body: string): void; closeAlert(): void; askUnsaved(a: UnsavedAsk | null): void }
export const useDialogs = create<DialogState>((set) => ({
  open: null, alert: null, unsaved: null,
  show: (open) => set({ open }), close: () => set({ open: null }),
  showAlert: (title, body) => set({ alert: { title, body } }), closeAlert: () => set({ alert: null }),
  askUnsaved: (unsaved) => set({ unsaved }),
}));
