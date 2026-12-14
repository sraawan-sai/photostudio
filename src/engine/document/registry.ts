/**
 * Holds open documents and their viewports outside of React/Zustand.
 * The UI stores only ids and small metadata; heavy objects live here.
 */
import { PSDocument } from './Document';
import { Viewport } from '../view/Viewport';

const docs = new Map<string, { doc: PSDocument; viewport: Viewport }>();

export function registerDocument(doc: PSDocument): void {
  docs.set(doc.id, { doc, viewport: new Viewport(doc.width, doc.height) });
}
export function getDocument(id: string | null | undefined): PSDocument | undefined {
  return id ? docs.get(id)?.doc : undefined;
}
export function getViewport(id: string | null | undefined): Viewport | undefined {
  return id ? docs.get(id)?.viewport : undefined;
}
export function unregisterDocument(id: string): void {
  docs.delete(id);
}
export function allDocuments(): PSDocument[] {
  return [...docs.values()].map((d) => d.doc);
}
