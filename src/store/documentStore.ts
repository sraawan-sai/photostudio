/**
 * Document list for the UI. Holds only ids + small metadata; pixel data and
 * viewports live in the engine registry. `rev` bumps whenever the active document
 * changes so panels can re-read snapshots.
 */
import { create } from 'zustand';
import {
  PSDocument, registerDocument, unregisterDocument, getDocument, type DocumentSpec,
} from '@engine/index';

export interface DocMeta { id: string; name: string; dirty: boolean; width: number; height: number }

interface DocumentState {
  docs: DocMeta[];
  activeId: string | null;
  rev: number;
  createDocument(spec: DocumentSpec): PSDocument;
  addExisting(doc: PSDocument): void;
  closeDocument(id: string): void;
  setActive(id: string): void;
}

const unsubs = new Map<string, () => void>();

export const useDocuments = create<DocumentState>((set, get) => ({
  docs: [],
  activeId: null,
  rev: 0,
  createDocument(spec) {
    const doc = new PSDocument(spec);
    get().addExisting(doc);
    return doc;
  },
  addExisting(doc) {
    registerDocument(doc);
    unsubs.set(doc.id, doc.events.on('changed', () => {
      set((s) => ({
        rev: s.rev + 1,
        docs: s.docs.map((d) => (d.id === doc.id ? { ...d, name: doc.name, dirty: doc.dirty, width: doc.width, height: doc.height } : d)),
      }));
    }));
    set((s) => ({
      docs: [...s.docs, { id: doc.id, name: doc.name, dirty: doc.dirty, width: doc.width, height: doc.height }],
      activeId: doc.id,
      rev: s.rev + 1,
    }));
  },
  closeDocument(id) {
    unsubs.get(id)?.();
    unsubs.delete(id);
    unregisterDocument(id);
    set((s) => {
      const idx = s.docs.findIndex((d) => d.id === id);
      const docs = s.docs.filter((d) => d.id !== id);
      const activeId = s.activeId === id ? (docs[Math.min(idx, docs.length - 1)]?.id ?? null) : s.activeId;
      return { docs, activeId, rev: s.rev + 1 };
    });
  },
  setActive(id) {
    if (get().docs.some((d) => d.id === id)) set((s) => ({ activeId: id, rev: s.rev + 1 }));
  },
}));

export function useActiveDocument(): PSDocument | undefined {
  const id = useDocuments((s) => s.activeId);
  useDocuments((s) => s.rev); // subscribe to changes
  return getDocument(id);
}

export function activeDocument(): PSDocument | undefined {
  return getDocument(useDocuments.getState().activeId);
}
