/**
 * Command registry: the single source for menus, keyboard shortcuts and (Phase 13)
 * action recording. Commands whose engine has not landed yet stay visible but
 * disabled, labelled with the phase that delivers them.
 */
import { docCommands, layerGroups, getViewport, getDocument, TOOLS, PSDocument, type ToolId } from '@engine/index';
import { useDocuments, activeDocument } from '../store/documentStore';
import { useView } from '../store/viewStore';
import { useTools } from '../store/toolStore';
import { useDialogs } from '../store/dialogStore';
import { useWorkspace } from '../store/workspaceStore';
import { useShortcuts } from '../store/shortcutStore';
import { useInfo } from '../store/infoStore';
import { decodeImage, pickImageFiles, saveBytes, type PickedFile } from './platform';
import { usePrint } from '../store/printStore';
import { checkForUpdates } from './updates';
import { createA4Layout } from '@engine/index';
import { useTransform } from '../store/transformStore';
import * as ed from './editCommands';
import * as fc from './fileCommands';
import { isPstudio, readPstudio } from '@engine/file/pstudio';
import { pstudioKind } from '@engine/file/layoutFile';
import { openLayoutFile, saveLayoutAs } from './session';
import { isTIFF, decodeTIFF, readJpegDpi } from '@engine/file/formats';
import { readPngDpi } from '@engine/print/png';

export type MenuName = 'File' | 'Edit' | 'Image' | 'Layer' | 'Type' | 'Select' | 'Filter' | 'View' | 'Window' | 'Help' | 'Tools';

export interface Command {
  id: string;
  label: string;
  menu: MenuName;
  /** submenu path inside the menu, e.g. ['Arrange'] */
  submenu?: string;
  /** insert a separator before this item */
  sep?: boolean;
  key?: string;
  /** phase that delivers it; omitted = available now */
  phase?: number;
  needsDoc?: boolean;
  checked?: () => boolean;
  enabled?: () => boolean;
  run?: () => void | Promise<void>;
}

const redraw = () => useView.getState().redraw();
const withVp = (fn: (vp: NonNullable<ReturnType<typeof getViewport>>) => void) => () => {
  const vp = getViewport(useDocuments.getState().activeId);
  if (vp) { fn(vp); redraw(); }
};
const withDoc = (fn: (d: PSDocument) => void) => () => { const d = activeDocument(); if (d) fn(d); };
const status = (m: string) => useInfo.getState().set({ message: m });
const hasSel = () => !!activeDocument()?.selection;
const dlg = (id: Parameters<ReturnType<typeof useDialogs.getState>['show']>[0]) => () => useDialogs.getState().show(id);

export async function openImages(asLayers = false): Promise<void> {
  await openFiles(await pickImageFiles(), asLayers);
}

/** Open (or place) files from any source: the Open dialog, a drop, or the OS (double-click / Open with). */
/** PSD files start with the signature "8BPS", whatever they are called. */
async function isPsd(f: PickedFile): Promise<boolean> {
  if (/\.psd$/i.test(f.name)) return true;
  const head = new Uint8Array(await f.blob.slice(0, 4).arrayBuffer());
  return head[0] === 0x38 && head[1] === 0x42 && head[2] === 0x50 && head[3] === 0x53;
}

/** Edit › Free Transform (Ctrl+T): start transforming the active layer, or apply the transform in progress. */
function freeTransform(): void {
  const id = useDocuments.getState().activeId;
  if (!id) return;
  const xf = useTransform.getState();
  if (xf.session) { xf.commit(); return; }
  const why = xf.begin(id);
  if (why) useDialogs.getState().showAlert('Free Transform', why);
  else status('Free Transform: drag a handle to scale (Shift: free, Alt: from centre), outside to rotate, inside to move. Enter applies, Esc cancels.');
}

export async function openFiles(files: PickedFile[], asLayers = false): Promise<void> {
  for (const f of files) {
    if (await isPsd(f)) { await openPsd(f, asLayers); continue; }
    const head = new Uint8Array(await f.blob.slice(0, 8).arrayBuffer());
    if (isPstudio(head)) { await openPstudio(f, asLayers); continue; }
    try {
      const bytes = new Uint8Array(await f.blob.arrayBuffer());
      const img = isTIFF(head) ? await decodeTIFF(bytes) : await decodeImage(f.blob);
      const dpi: number | null = ('dpi' in img ? (img.dpi as number | null) : null) ?? readPngDpi(bytes) ?? readJpegDpi(bytes);
      if (asLayers && activeDocument()) {
        docCommands.placeImagePixels(activeDocument()!, f.name.replace(/\.[^.]+$/, ''), img.data, img.width, img.height);
      } else {
        const doc = useDocuments.getState().createDocument({
          name: f.name, width: img.width, height: img.height, resolution: dpi && dpi >= 1 && dpi <= 10000 ? dpi : 72, colorMode: 'RGB', bitDepth: 8, background: 'transparent',
        });
        const layer = doc.layers[0]!;
        layer.name = 'Background';
        layer.pixels.set(img.data);
        doc.invalidate(layer.id);
        doc.dirty = false;
        doc.history.clear();
        requestAnimationFrame(withVp((vp) => vp.fitOnScreen()));
      }
      status(`Opened ${f.name} (${img.width}×${img.height})`);
    } catch (e) {
      useDialogs.getState().showAlert('Could not open file', `${f.name}: ${(e as Error).message || 'unsupported or corrupt image'}`);
    }
  }
}

/** Open a PhotoStudio document (or, Place Embedded, add its flattened image as one layer). */
async function openPstudio(f: PickedFile, asLayer: boolean): Promise<void> {
  status(`Reading ${f.name}…`);
  const bytes = new Uint8Array(await f.blob.arrayBuffer());
  if (pstudioKind(bytes) === 'print-layout') { await openLayoutFile(f.name, bytes); return; }
  const { doc, issues } = await readPstudio(bytes, f.name);
  if (!doc) {
    useDialogs.getState().showAlert('Could not open document', `${f.name}:\n${issues.map((e) => e.message).join('\n')}`);
    status(`Could not open ${f.name}`);
    return;
  }
  const target = activeDocument();
  if (asLayer && target) {
    docCommands.placeImagePixels(target, f.name.replace(/\.[^.]+$/, ''), doc.composite(), doc.width, doc.height);
    status(`Placed ${f.name} as one layer (${doc.width}×${doc.height})`);
    return;
  }
  // the same file already open: switch to it instead of opening a second copy
  const open = f.path ? useDocuments.getState().docs.find((d) => getDocument(d.id)?.filePath === f.path) : undefined;
  if (open) { useDocuments.getState().setActive(open.id); status(`${f.name} is already open.`); return; }
  doc.filePath = f.path ?? null;
  useDocuments.getState().addExisting(doc);
  requestAnimationFrame(withVp((vp) => vp.fitOnScreen()));
  status(`Opened ${f.name} (${doc.width}×${doc.height}, ${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'})`);
  if (issues.length) useDialogs.getState().showAlert(`Opened ${f.name} with ${issues.length} change${issues.length === 1 ? '' : 's'}`, issues.map((w) => `• ${w.message}`).join('\n'));
}

/**
 * Open a PSD as a layered document, or (Place Embedded) add its flattened image
 * as one layer. Anything changed on the way in is shown to the user.
 */
async function openPsd(f: PickedFile, asLayer: boolean): Promise<void> {
  status(`Reading ${f.name}…`);
  const { importPsd } = await import('@engine/psd/psdImport');
  const { doc, issues } = importPsd(new Uint8Array(await f.blob.arrayBuffer()), f.name);
  const errors = issues.filter((i) => i.level === 'error');
  if (!doc || errors.length) {
    useDialogs.getState().showAlert('Could not open PSD', `${f.name}:\n${errors.map((e) => e.message).join('\n')}`);
    status(`Could not open ${f.name}`);
    return;
  }
  const target = activeDocument();
  if (asLayer && target) {
    docCommands.placeImagePixels(target, f.name.replace(/\.[^.]+$/, ''), doc.composite(), doc.width, doc.height);
    status(`Placed ${f.name} as one layer (${doc.width}×${doc.height})`);
    return;
  }
  const warnings = issues.filter((i) => i.level === 'warning');
  // Ctrl+S saves back into this PSD, unless something in it had to be changed on the way in
  doc.filePath = warnings.length ? null : f.path ?? null;
  useDocuments.getState().addExisting(doc);
  requestAnimationFrame(withVp((vp) => vp.fitOnScreen()));
  status(`Opened ${f.name} (${doc.width}×${doc.height}, ${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'})`);
  if (warnings.length) {
    useDialogs.getState().showAlert(
      `Opened ${f.name} with ${warnings.length} change${warnings.length === 1 ? '' : 's'}`,
      warnings.map((w) => `• ${w.message}`).join('\n'),
    );
  }
}

export async function exportPNG(): Promise<void> {
  const d = activeDocument();
  if (!d) return;
  const c = document.createElement('canvas');
  c.width = d.width; c.height = d.height;
  c.getContext('2d')!.putImageData(new ImageData(d.composite().slice() as Uint8ClampedArray<ArrayBuffer>, d.width, d.height), 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) return;
  const name = d.name.replace(/\.[^.]+$/, '') + '.png';
  const saved = await saveBytes(name, new Uint8Array(await blob.arrayBuffer()), 'image/png');
  if (saved) status(`Exported ${saved}`);
}

export async function exportPSD(): Promise<void> {
  const d = activeDocument();
  if (!d) return;
  const { exportPsdBytes, psdExportIssues } = await import('@engine/psd/psd');
  const errors = psdExportIssues(d).filter((i) => i.level === 'error');
  if (errors.length) {
    useDialogs.getState().showAlert('Cannot export as PSD', errors.map((e) => e.message).join('\n'));
    return;
  }
  status('Writing PSD…');
  let bytes: Uint8Array;
  try {
    bytes = exportPsdBytes(d);
  } catch (e) {
    useDialogs.getState().showAlert('PSD export failed', (e as Error).message || String(e));
    return;
  }
  const name = d.name.replace(/\.[^.]+$/, '') + '.psd';
  const saved = await saveBytes(name, bytes, 'image/vnd.adobe.photoshop');
  status(saved ? `Exported ${saved} (${d.layers.length} layer${d.layers.length === 1 ? '' : 's'})` : 'PSD export cancelled');
}

function toolCommands(): Command[] {
  const keys = [...new Set(TOOLS.filter((t) => t.key).map((t) => t.key!))];
  return keys.map((k) => {
    const names = TOOLS.filter((t) => t.key === k).map((t) => t.name.replace(/ Tool$/, ''));
    return { id: `tool.${k}`, label: names.join(' / '), menu: 'Tools' as MenuName, key: k, run: () => useTools.getState().cycleByKey(k, false) };
  });
}

const W = () => useWorkspace.getState();

export const COMMANDS: Command[] = [
  // File
  { id: 'file.new', label: 'New…', menu: 'File', key: 'Mod+N', run: () => useDialogs.getState().show('new') },
  { id: 'file.open', label: 'Open…', menu: 'File', key: 'Mod+O', run: () => openImages(false) },
  { id: 'file.newPrintLayout', label: 'New A4 Print Layout…', menu: 'File', key: 'Mod+Alt+P', run: () => { usePrint.getState().patchLayout({ ...createA4Layout(), count: usePrint.getState().layout.count, frames: usePrint.getState().layout.frames }); usePrint.getState().setMode('print'); } },
  { id: 'file.place', label: 'Place Embedded…', menu: 'File', sep: true, needsDoc: true, run: () => openImages(true) },
  { id: 'file.close', label: 'Close', menu: 'File', key: 'Mod+W', sep: true, needsDoc: true, run: () => { const id = useDocuments.getState().activeId; if (id) fc.requestClose(id); } },
  { id: 'file.closeAll', label: 'Close All', menu: 'File', key: 'Mod+Alt+W', run: () => fc.requestCloseAll() },
  { id: 'file.save', label: 'Save', menu: 'File', key: 'Mod+S', sep: true, enabled: () => !!activeDocument() || usePrint.getState().mode === 'print', run: async () => { if (usePrint.getState().mode === 'print') await saveLayoutAs(); else await fc.saveDocument(); } },
  { id: 'file.saveAs', label: 'Save As…', menu: 'File', key: 'Mod+Shift+S', needsDoc: true, run: async () => { await fc.saveDocument(activeDocument(), true); } },
  { id: 'file.saveLayout', label: 'Save Print Layout…', menu: 'File', run: () => saveLayoutAs() },
  { id: 'file.exportPng', label: 'Quick Export as PNG', menu: 'File', submenu: 'Export', needsDoc: true, run: exportPNG },
  { id: 'file.exportPsd', label: 'Export as PSD (layered)…', menu: 'File', submenu: 'Export', needsDoc: true, run: exportPSD },
  { id: 'file.exportAs', label: 'Export As… (JPEG, WebP, TIFF, BMP, GIF, SVG, PDF)', menu: 'File', submenu: 'Export', key: 'Mod+Alt+Shift+W', needsDoc: true, run: dlg('export-as') },
  { id: 'file.automateBatch', label: 'Batch…', menu: 'File', submenu: 'Automate', phase: 13 },
  { id: 'file.printLayout', label: 'Print Layout Workspace', menu: 'File', sep: true, checked: () => usePrint.getState().mode === 'print', run: () => usePrint.getState().setMode(usePrint.getState().mode === 'print' ? 'edit' : 'print') },
  { id: 'file.print', label: 'Print Preview…', menu: 'File', key: 'Mod+P', run: () => {
    // in the editor, print the open document; in the Print Layout workspace (or with nothing open), the layout
    if (usePrint.getState().mode !== 'print' && activeDocument()) { useDialogs.getState().show('doc-print'); return; }
    usePrint.getState().setMode('print'); usePrint.getState().setPreview(true);
  } },

  // Edit
  { id: 'edit.undo', label: 'Undo', menu: 'Edit', key: 'Mod+Z', needsDoc: true, enabled: () => !!activeDocument()?.history.canUndo, run: withDoc((d) => d.history.undo()) },
  { id: 'edit.redo', label: 'Redo', menu: 'Edit', key: 'Mod+Shift+Z', needsDoc: true, enabled: () => !!activeDocument()?.history.canRedo, run: withDoc((d) => d.history.redo()) },
  { id: 'edit.stepBack', label: 'Step Backward', menu: 'Edit', key: 'Mod+Alt+Z', needsDoc: true, run: withDoc((d) => d.history.undo()) },
  { id: 'edit.cut', label: 'Cut', menu: 'Edit', key: 'Mod+X', sep: true, needsDoc: true, enabled: hasSel, run: ed.cut },
  { id: 'edit.copy', label: 'Copy', menu: 'Edit', key: 'Mod+C', needsDoc: true, run: () => ed.copy() },
  { id: 'edit.copyMerged', label: 'Copy Merged', menu: 'Edit', key: 'Mod+Shift+C', needsDoc: true, run: () => ed.copy(true) },
  { id: 'edit.paste', label: 'Paste', menu: 'Edit', key: 'Mod+V', needsDoc: true, run: () => ed.paste() },
  { id: 'edit.pasteInPlace', label: 'Paste in Place', menu: 'Edit', key: 'Mod+Shift+V', needsDoc: true, run: () => ed.paste(true) },
  { id: 'edit.clear', label: 'Clear', menu: 'Edit', key: 'Delete', needsDoc: true, enabled: hasSel, run: ed.clear },
  { id: 'edit.clearBackspace', label: 'Clear (Backspace)', menu: 'Tools', key: 'Backspace', needsDoc: true, run: ed.clear },
  { id: 'edit.fill', label: 'Fill…', menu: 'Edit', key: 'Shift+F5', sep: true, needsDoc: true, run: dlg('fill') },
  { id: 'edit.fillForeground', label: 'Fill with Foreground Color', menu: 'Tools', key: 'Alt+Backspace', needsDoc: true, run: () => ed.fill(ed.fgColor(), 1, false, 'Fill') },
  { id: 'edit.fillBackground', label: 'Fill with Background Color', menu: 'Tools', key: 'Mod+Backspace', needsDoc: true, run: () => ed.fill(ed.bgColor(), 1, false, 'Fill') },
  { id: 'edit.stroke', label: 'Stroke…', menu: 'Edit', needsDoc: true, enabled: hasSel, run: dlg('stroke') },
  { id: 'edit.freeTransform', label: 'Free Transform', menu: 'Edit', key: 'Mod+T', sep: true, needsDoc: true, run: freeTransform },
  { id: 'edit.contentAwareScale', label: 'Content-Aware Scale', menu: 'Edit', key: 'Mod+Alt+Shift+C', phase: 9 },
  { id: 'edit.shortcuts', label: 'Keyboard Shortcuts…', menu: 'Edit', key: 'Mod+Alt+Shift+K', sep: true, run: () => useDialogs.getState().show('shortcuts') },
  { id: 'edit.preferences', label: 'Preferences…', menu: 'Edit', key: 'Mod+K', run: () => useDialogs.getState().show('preferences') },

  // Image
  { id: 'image.mode', label: 'Mode', menu: 'Image', phase: 10 },
  { id: 'image.adjustments', label: 'Adjustments', menu: 'Image', phase: 7 },
  { id: 'image.autoTone', label: 'Auto Tone', menu: 'Image', key: 'Mod+Shift+L', sep: true, phase: 7 },
  { id: 'image.imageSize', label: 'Image Size…', menu: 'Image', key: 'Mod+Alt+I', sep: true, needsDoc: true, run: dlg('image-size') },
  { id: 'image.canvasSize', label: 'Canvas Size…', menu: 'Image', key: 'Mod+Alt+C', needsDoc: true, run: dlg('canvas-size') },
  { id: 'image.rotate180', label: '180°', menu: 'Image', submenu: 'Image Rotation', needsDoc: true, run: () => ed.rotate('180') },
  { id: 'image.rotateCW', label: '90° Clockwise', menu: 'Image', submenu: 'Image Rotation', needsDoc: true, run: () => ed.rotate('cw') },
  { id: 'image.rotateCCW', label: '90° Counter Clockwise', menu: 'Image', submenu: 'Image Rotation', needsDoc: true, run: () => ed.rotate('ccw') },
  { id: 'image.flipH', label: 'Flip Canvas Horizontal', menu: 'Image', submenu: 'Image Rotation', sep: true, needsDoc: true, run: () => ed.rotate('flip-h') },
  { id: 'image.flipV', label: 'Flip Canvas Vertical', menu: 'Image', submenu: 'Image Rotation', needsDoc: true, run: () => ed.rotate('flip-v') },
  { id: 'image.crop', label: 'Crop', menu: 'Image', needsDoc: true, enabled: hasSel, run: ed.cropToSelection },
  { id: 'image.trim', label: 'Trim…', menu: 'Image', needsDoc: true, run: dlg('trim') },

  // Layer
  { id: 'layer.new', label: 'New Layer', menu: 'Layer', key: 'Mod+Shift+N', needsDoc: true, run: withDoc((d) => docCommands.addLayer(d)) },
  { id: 'layer.duplicate', label: 'Duplicate Layer', menu: 'Layer', key: 'Mod+J', needsDoc: true, run: () => ed.duplicateOrViaCopy(docCommands.duplicateLayer) },
  { id: 'layer.viaCut', label: 'Layer via Cut', menu: 'Layer', key: 'Mod+Shift+J', needsDoc: true, enabled: hasSel, run: ed.layerViaCut },
  { id: 'layer.delete', label: 'Delete Layer', menu: 'Layer', needsDoc: true, enabled: () => (activeDocument()?.layers.length ?? 0) > 1, run: ed.deleteSelectedLayers },
  { id: 'layer.style', label: 'Layer Style', menu: 'Layer', sep: true, phase: 6 },
  { id: 'layer.newAdjustment', label: 'New Adjustment Layer', menu: 'Layer', phase: 7 },
  { id: 'layer.mask', label: 'Layer Mask', menu: 'Layer', phase: 6 },
  { id: 'layer.clipping', label: 'Create Clipping Mask', menu: 'Layer', key: 'Mod+Alt+G', phase: 6 },
  { id: 'layer.smartObject', label: 'Convert to Smart Object', menu: 'Layer', sep: true, phase: 8 },
  { id: 'layer.group', label: 'Group Layers', menu: 'Layer', key: 'Mod+G', sep: true, needsDoc: true, run: ed.groupSelectedLayers },
  { id: 'layer.ungroup', label: 'Ungroup Layers', menu: 'Layer', key: 'Mod+Shift+G', needsDoc: true, enabled: () => !!ed.currentGroup(), run: ed.ungroupLayers },
  { id: 'layer.link', label: 'Link / Unlink Layers', menu: 'Layer', needsDoc: true, run: ed.toggleLinkLayers },
  { id: 'layer.forward', label: 'Bring Forward', menu: 'Layer', submenu: 'Arrange', key: 'Mod+]', sep: true, needsDoc: true, run: withDoc((d) => layerGroups.arrange(d, 'forward')) },
  { id: 'layer.backward', label: 'Send Backward', menu: 'Layer', submenu: 'Arrange', key: 'Mod+[', needsDoc: true, run: withDoc((d) => layerGroups.arrange(d, 'backward')) },
  { id: 'layer.front', label: 'Bring to Front', menu: 'Layer', submenu: 'Arrange', key: 'Mod+Shift+]', needsDoc: true, run: withDoc((d) => layerGroups.arrange(d, 'front')) },
  { id: 'layer.back', label: 'Send to Back', menu: 'Layer', submenu: 'Arrange', key: 'Mod+Shift+[', needsDoc: true, run: withDoc((d) => layerGroups.arrange(d, 'back')) },
  { id: 'layer.mergeDown', label: 'Merge Down / Merge Layers', menu: 'Layer', key: 'Mod+E', sep: true, needsDoc: true, run: ed.mergeDown },
  { id: 'layer.mergeVisible', label: 'Merge Visible', menu: 'Layer', key: 'Mod+Shift+E', needsDoc: true, run: ed.mergeVisible },
  { id: 'layer.flatten', label: 'Flatten Image', menu: 'Layer', needsDoc: true, run: ed.flatten },

  // Type
  { id: 'type.panels', label: 'Panels', menu: 'Type', submenu: 'Panels', run: () => W().showPanel('character') },
  { id: 'type.warp', label: 'Warp Text…', menu: 'Type', phase: 5 },
  { id: 'type.convertToShape', label: 'Convert to Shape', menu: 'Type', phase: 5 },
  { id: 'type.rasterize', label: 'Rasterize Type Layer', menu: 'Type', phase: 5 },

  // Select
  { id: 'select.all', label: 'All', menu: 'Select', key: 'Mod+A', needsDoc: true, run: ed.selectAll },
  { id: 'select.allLayers', label: 'All Layers', menu: 'Select', key: 'Mod+Alt+A', needsDoc: true, run: withDoc((d) => layerGroups.selectLayers(d, d.layers.filter((l) => !(l.locked && l.name === 'Background' && d.layers[0] === l)).map((l) => l.id))) },
  { id: 'select.deselect', label: 'Deselect', menu: 'Select', key: 'Mod+D', needsDoc: true, enabled: hasSel, run: ed.deselect },
  { id: 'select.reselect', label: 'Reselect', menu: 'Select', key: 'Mod+Shift+D', needsDoc: true, enabled: () => !!activeDocument()?.lastSelection, run: ed.reselect },
  { id: 'select.inverse', label: 'Inverse', menu: 'Select', key: 'Mod+Shift+I', needsDoc: true, enabled: hasSel, run: ed.inverse },
  { id: 'select.colorRange', label: 'Color Range…', menu: 'Select', sep: true, phase: 8 },
  { id: 'select.subject', label: 'Subject', menu: 'Select', phase: 12 },
  { id: 'select.mask', label: 'Select and Mask…', menu: 'Select', key: 'Mod+Alt+R', phase: 8 },
  { id: 'select.border', label: 'Border…', menu: 'Select', submenu: 'Modify', needsDoc: true, enabled: hasSel, run: dlg('modify-border') },
  { id: 'select.expand', label: 'Expand…', menu: 'Select', submenu: 'Modify', needsDoc: true, enabled: hasSel, run: dlg('modify-expand') },
  { id: 'select.contract', label: 'Contract…', menu: 'Select', submenu: 'Modify', needsDoc: true, enabled: hasSel, run: dlg('modify-contract') },
  { id: 'select.feather', label: 'Feather…', menu: 'Select', submenu: 'Modify', key: 'Shift+F6', needsDoc: true, enabled: hasSel, run: dlg('modify-feather') },
  { id: 'select.save', label: 'Save Selection…', menu: 'Select', sep: true, phase: 8 },

  // Filter
  { id: 'filter.gallery', label: 'Filter Gallery…', menu: 'Filter', phase: 7 },
  { id: 'filter.cameraRaw', label: 'Camera Raw Filter…', menu: 'Filter', key: 'Mod+Shift+A', phase: 10 },
  { id: 'filter.lensCorrection', label: 'Lens Correction…', menu: 'Filter', key: 'Mod+Shift+R', phase: 7 },
  { id: 'filter.liquify', label: 'Liquify…', menu: 'Filter', key: 'Mod+Shift+X', phase: 7 },
  { id: 'filter.blur', label: 'Blur', menu: 'Filter', sep: true, phase: 7 },
  { id: 'filter.distort', label: 'Distort', menu: 'Filter', phase: 7 },
  { id: 'filter.noise', label: 'Noise', menu: 'Filter', phase: 7 },
  { id: 'filter.pixelate', label: 'Pixelate', menu: 'Filter', phase: 7 },
  { id: 'filter.sharpen', label: 'Sharpen', menu: 'Filter', phase: 7 },
  { id: 'filter.stylize', label: 'Stylize', menu: 'Filter', phase: 7 },
  { id: 'filter.neural', label: 'Neural Filters…', menu: 'Filter', sep: true, phase: 12 },

  // View
  { id: 'view.zoomIn', label: 'Zoom In', menu: 'View', key: 'Mod+=', needsDoc: true, run: withVp((vp) => vp.zoomIn()) },
  { id: 'view.zoomOut', label: 'Zoom Out', menu: 'View', key: 'Mod+-', needsDoc: true, run: withVp((vp) => vp.zoomOut()) },
  { id: 'view.fit', label: 'Fit on Screen', menu: 'View', key: 'Mod+0', needsDoc: true, run: withVp((vp) => vp.fitOnScreen()) },
  { id: 'view.actual', label: '100%', menu: 'View', key: 'Mod+1', needsDoc: true, run: withVp((vp) => vp.actualPixels()) },
  { id: 'view.resetRotation', label: 'Reset View Rotation', menu: 'View', needsDoc: true, run: withVp((vp) => { vp.rotation = 0; }) },
  { id: 'view.pixelGrid', label: 'Pixel Grid', menu: 'View', submenu: 'Show', checked: () => useView.getState().showPixelGrid, run: () => useView.getState().toggle('showPixelGrid') },
  { id: 'view.grid', label: 'Grid', menu: 'View', submenu: 'Show', key: "Mod+'", checked: () => useView.getState().showGrid, run: () => useView.getState().toggle('showGrid') },
  { id: 'view.guides', label: 'Guides', menu: 'View', submenu: 'Show', key: 'Mod+;', checked: () => useView.getState().showGuides, run: () => useView.getState().toggle('showGuides') },
  { id: 'view.rulers', label: 'Rulers', menu: 'View', key: 'Mod+R', sep: true, checked: () => useView.getState().showRulers, run: () => useView.getState().toggle('showRulers') },
  { id: 'view.snap', label: 'Snap', menu: 'View', key: 'Mod+Shift+;', sep: true, checked: () => useView.getState().snap, run: () => useView.getState().toggle('snap') },
  { id: 'view.snapGuides', label: 'Guides', menu: 'View', submenu: 'Snap To', checked: () => useView.getState().snapToGuides, run: () => useView.getState().setPref('snapToGuides', !useView.getState().snapToGuides) },
  { id: 'view.snapGrid', label: 'Grid', menu: 'View', submenu: 'Snap To', checked: () => useView.getState().snapToGrid, run: () => useView.getState().setPref('snapToGrid', !useView.getState().snapToGrid) },
  { id: 'view.snapBounds', label: 'Document Bounds', menu: 'View', submenu: 'Snap To', checked: () => useView.getState().snapToBounds, run: () => useView.getState().setPref('snapToBounds', !useView.getState().snapToBounds) },
  { id: 'view.newGuide', label: 'New Guide…', menu: 'View', sep: true, needsDoc: true, run: () => useDialogs.getState().show('new-guide') },
  { id: 'view.clearGuides', label: 'Clear Guides', menu: 'View', needsDoc: true, run: withDoc((d) => docCommands.clearGuides(d)) },
  ...(['px', 'in', 'cm', 'mm', 'pt'] as const).map((u, i): Command => ({
    id: `view.units.${u}`, label: { px: 'Pixels', in: 'Inches', cm: 'Centimeters', mm: 'Millimeters', pt: 'Points' }[u], menu: 'View', submenu: 'Ruler Units', sep: i === 0,
    checked: () => useView.getState().units === u, run: () => useView.getState().setPref('units', u),
  })),

  // Window — panel toggles are generated in the menu bar; theme + workspace here
  { id: 'window.printWorkspace', label: 'Print Layout (A4)', menu: 'Window', submenu: 'Workspace', checked: () => usePrint.getState().mode === 'print', run: () => usePrint.getState().setMode(usePrint.getState().mode === 'print' ? 'edit' : 'print') },
  { id: 'window.resetWorkspace', label: 'Reset Workspace', menu: 'Window', submenu: 'Workspace', run: () => W().resetWorkspace() },
  { id: 'window.saveWorkspace', label: 'New Workspace…', menu: 'Window', submenu: 'Workspace', run: () => useDialogs.getState().show('save-workspace') },
  ...(['darkest', 'dark', 'medium', 'light'] as const).map((t): Command => ({
    id: `window.theme.${t}`, label: t[0]!.toUpperCase() + t.slice(1), menu: 'Window', submenu: 'Theme', checked: () => W().theme === t, run: () => W().setTheme(t),
  })),

  // Help
  { id: 'help.status', label: 'Feature Status & Roadmap…', menu: 'Help', run: () => useDialogs.getState().show('status') },
  { id: 'help.updates', label: 'Check for Updates…', menu: 'Help', sep: true, run: () => checkForUpdates() },
  { id: 'help.about', label: 'About PhotoStudio', menu: 'Help', run: () => useDialogs.getState().show('about') },

  ...toolCommands(),
  { id: 'colors.swap', label: 'Swap Foreground/Background', menu: 'Tools', key: 'X', run: () => useTools.getState().swapColors() },
  { id: 'colors.reset', label: 'Default Foreground/Background', menu: 'Tools', key: 'D', run: () => useTools.getState().resetColors() },
];

export function getCommand(id: string): Command | undefined {
  return COMMANDS.find((c) => c.id === id);
}

export function effectiveKey(c: Command): string {
  const o = useShortcuts.getState().overrides;
  return c.id in o ? o[c.id]! : (c.key ?? '');
}

export function isEnabled(c: Command): boolean {
  if (c.phase) return false;
  if (c.needsDoc && !activeDocument()) return false;
  return c.enabled ? c.enabled() : true;
}

export function runCommand(id: string): boolean {
  const c = getCommand(id);
  if (!c || !c.run || !isEnabled(c)) return false;
  void c.run();
  return true;
}

/** Switch tool by id (used by toolbar clicks). */
export function selectTool(id: ToolId): void {
  useTools.getState().setTool(id);
}
