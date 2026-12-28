/**
 * Holds open documents and their viewports outside of React/Zustand.
 * The UI stores only ids and small metadata; heavy objects live here.
 */
import { PSDocument } from './Document';
import { Viewport } from '../view/Viewport';

const docs = new Map<string, { doc: PSDocument; viewport: Viewport }>();

export function registerDocument(doc: PSDocument): void {
  const viewport = new Viewport(doc.width, doc.height);
  docs.set(doc.id, { doc, viewport });
  // Image Size, Canvas Size, Crop and Rotate change the canvas: re-fit the view
  doc.events.on('changed', ({ reason }) => {
    if (reason !== 'size' || (viewport.docWidth === doc.width && viewport.docHeight === doc.height)) return;
    viewport.docWidth = doc.width; viewport.docHeight = doc.height;
    viewport.fitOnScreen();
  });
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
