/**
 * PSD import (Phase 9, first slice).
 *
 * Builds a PSDocument from a PSD file using only what the document model can
 * represent today (8-bit RGBA raster layers). Anything that has to change on the
 * way in is reported in `issues`, per layer, so the UI can tell the user:
 *
 * - groups are kept (name, visibility, opacity, lock, open/closed); a group blend
 *   mode other than Pass Through is shown as Pass Through;
 * - layer masks are applied to the layer's alpha, so the image looks the same;
 * - text, shape and smart-object layers keep their rendered pixels but are no
 *   longer editable as such;
 * - adjustment layers and layer effects cannot be represented yet and are
 *   listed as not imported.
 *
 * Unsupported files (non-RGB, non-8-bit) are refused, never silently converted.
 */
import { readPsd, type Layer as PsdLayer, type Psd, type LayerMaskData } from 'ag-psd';
import { PSDocument, type RasterLayer, type LayerGroup } from '../document/Document';
import { uid } from '../util/id';
import type { BlendMode } from '../document/types';
import type { PsdIssue } from './psd';

const BLEND_IN: Record<string, BlendMode> = {
  normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten', 'color dodge': 'color-dodge', 'color burn': 'color-burn',
  difference: 'difference', exclusion: 'exclusion', 'soft light': 'soft-light', 'hard light': 'hard-light',
  hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};

const RGB_MODE = 3; // ag-psd ColorMode.RGB (const enum, not importable at runtime)

export interface PsdImportResult {
  /** null when the file cannot be opened (see the 'error' issues) */
  doc: PSDocument | null;
  issues: PsdIssue[];
}

/** Where a layer sits: its group, and the group path for messages. */
interface Inherited { groupId?: string; path: string }

export function importPsd(bytes: Uint8Array, name: string): PsdImportResult {
  let psd: Psd;
  try {
    psd = readPsd(bytes, { useImageData: true, skipThumbnail: true });
  } catch (e) {
    return { doc: null, issues: [{ level: 'error', message: `Not a readable PSD file: ${(e as Error).message || String(e)}` }] };
  }

  const errors: PsdIssue[] = [];
  if (psd.colorMode !== undefined && psd.colorMode !== RGB_MODE) errors.push({ level: 'error', message: 'Only RGB PSD files can be opened yet (this file uses another colour mode).' });
  if ((psd.bitsPerChannel ?? 8) !== 8) errors.push({ level: 'error', message: `${psd.bitsPerChannel}-bit PSD files cannot be opened yet (8-bit only).` });
  if (errors.length) return { doc: null, issues: errors };

  const res = psd.imageResources?.resolutionInfo;
  const ppi = res ? (res.horizontalResolutionUnit === 'PPCM' ? res.horizontalResolution * 2.54 : res.horizontalResolution) : 72;

  let doc: PSDocument;
  try {
    doc = new PSDocument({
      name, width: psd.width, height: psd.height, resolution: Math.round(ppi * 100) / 100,
      colorMode: 'RGB', bitDepth: 8, background: 'transparent',
    });
  } catch (e) {
    return { doc: null, issues: [{ level: 'error', message: (e as Error).message }] };
  }

  const issues: PsdIssue[] = [];
  const warn = (message: string) => issues.push({ level: 'warning', message });
  const layers: RasterLayer[] = [];
  const groups: LayerGroup[] = [];

  const visit = (list: PsdLayer[], inh: Inherited) => {
    for (const l of list) { // bottom → top, same order as the document model
      const label = inh.path + (l.name ?? 'Layer');
      if (l.children) {
        const g: LayerGroup = {
          id: uid('group'), name: l.name ?? 'Group', visible: !l.hidden, locked: !!l.protected?.all,
          opacity: clamp01(l.opacity ?? 1), collapsed: l.opened === false, ...(inh.groupId ? { parentId: inh.groupId } : {}),
        };
        groups.push(g);
        const bm = l.blendMode ?? 'pass through';
        if (bm !== 'pass through' && bm !== 'normal') warn(`Group "${label}" uses the "${bm}" blend mode; it shows as Pass Through.`);
        if (l.mask && !l.mask.disabled) warn(`The mask on group "${label}" was not imported.`);
        if (l.effects && Object.values(l.effects).some((v) => v && typeof v === 'object')) warn(`Layer effects on group "${label}" were not imported (they arrive in Phase 6).`);
        visit(l.children, { groupId: g.id, path: `${label} / ` });
        continue;
      }
      if (l.adjustment) {
        warn(`Adjustment layer "${label}" (${l.adjustment.type}) was not imported: adjustment layers arrive in Phase 7.`);
        continue;
      }
      const r = toRaster(doc, l, label, warn);
      if (inh.groupId) r.groupId = inh.groupId;
      if (l.linkGroup && l.linkGroupEnabled !== false) r.linkId = `link-${l.linkGroup}`;
      layers.push(r);
    }
  };

  if (psd.children?.length && !isFlatPlaceholder(psd.children)) {
    visit(psd.children, { path: '' });
  } else if (psd.imageData) {
    // Flat PSD (no layer section): the composite is the only image.
    const bg = doc.createRasterLayer('Background');
    blit(bg.pixels, doc.width, doc.height, psd.imageData.data, psd.imageData.width, psd.imageData.height, 0, 0);
    layers.push(bg);
  }

  if (!layers.length) {
    warn('The PSD had no importable layers; an empty layer was created.');
    layers.push(doc.createRasterLayer('Layer 1'));
  }
  if (layers.some((l) => l.blendMode !== 'normal')) {
    warn('Blend modes were kept and will be saved back to PSD, but display as Normal until Phase 6.');
  }

  // PhotoStudio 0.7.0 and older wrote the Background with Photoshop's Lock All, which left the
  // picture uneditable. A Background is never fully locked in Photoshop, so open it unlocked.
  const bottom = layers[0];
  if (bottom && bottom.locked && !bottom.groupId) bottom.locked = false;

  doc.layers = layers;
  doc.groups = groups;
  doc.activeLayerId = layers[layers.length - 1]!.id;
  doc.guides = (psd.imageResources?.gridAndGuidesInformation?.guides ?? []).map((g, i) => ({
    id: `guide-${i + 1}`, orientation: g.direction === 'horizontal' ? 'h' as const : 'v' as const, position: g.location,
  }));
  for (const l of layers) l.revision += 1;
  doc.touch('layers', true);
  doc.dirty = false;
  doc.history.clear();
  return { doc, issues };
}

function toRaster(doc: PSDocument, l: PsdLayer, label: string, warn: (m: string) => void): RasterLayer {
  // keep the layer's own bounds: content past the canvas edge is preserved, as in Photoshop
  const img = l.imageData && l.imageData.width > 0 && l.imageData.height > 0 ? l.imageData : null;
  const layer = img
    ? doc.createRasterLayer(l.name ?? 'Layer', { x: l.left ?? 0, y: l.top ?? 0, width: img.width, height: img.height })
    : doc.createRasterLayer(l.name ?? 'Layer');
  if (img) layer.pixels.set(img.data);
  layer.visible = !l.hidden;
  layer.opacity = clamp01((l.opacity ?? 1) * (l.fillOpacity ?? 1));
  layer.locked = !!l.protected?.all;

  const bm = l.blendMode ?? 'normal';
  if (BLEND_IN[bm]) layer.blendMode = BLEND_IN[bm]!;
  else warn(`Layer "${label}" uses the "${bm}" blend mode, which is not supported yet; it was set to Normal.`);

  if (l.text) warn(`Text layer "${label}" was imported as pixels; the text is not editable yet.`);
  if (l.placedLayer) warn(`Smart object "${label}" was imported as pixels.`);
  if (l.vectorFill || l.vectorMask) warn(`Shape/vector layer "${label}" was imported as pixels.`);
  if (l.effects && Object.values(l.effects).some((v) => v && typeof v === 'object')) {
    warn(`Layer effects on "${label}" were not imported (they arrive in Phase 6).`);
  }
  if (l.clipping) warn(`Clipping on "${label}" was not imported; the layer shows unclipped.`);

  if (l.mask && !l.mask.disabled) {
    const rel = l.mask.positionRelativeToLayer;
    applyMask(layer, l.mask, rel ? (l.left ?? 0) : 0, rel ? (l.top ?? 0) : 0);
    warn(`Layer mask on "${label}" was applied to the layer's pixels.`);
  }
  return layer;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Some writers (ag-psd among them) store a flat image as a single unnamed, empty
 * placeholder layer. Real empty layers from Photoshop always have a name.
 */
function isFlatPlaceholder(children: PsdLayer[]): boolean {
  if (children.length !== 1) return false;
  const l = children[0]!;
  return !l.name && !l.imageData && !l.children && !l.adjustment && (l.right ?? 0) - (l.left ?? 0) <= 0 && (l.bottom ?? 0) - (l.top ?? 0) <= 0;
}

/** Copy an RGBA image into a document-sized buffer at (ox, oy), clipped to the document. */
function blit(dst: Uint8ClampedArray, dw: number, dh: number, src: ArrayLike<number>, sw: number, sh: number, ox: number, oy: number): void {
  const x0 = Math.max(0, ox), y0 = Math.max(0, oy);
  const x1 = Math.min(dw, ox + sw), y1 = Math.min(dh, oy + sh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const si = ((y - oy) * sw + (x - ox)) * 4, di = (y * dw + x) * 4;
      dst[di] = src[si]!; dst[di + 1] = src[si + 1]!; dst[di + 2] = src[si + 2]!; dst[di + 3] = src[si + 3]!;
    }
  }
}

/** Multiply layer alpha by the mask (grey value in the mask's red channel); outside the mask uses its default colour. */
function applyMask(layer: RasterLayer, m: LayerMaskData, offX = 0, offY = 0): void {
  const px = layer.pixels, dw = layer.width, dh = layer.height;
  const def = (m.defaultColor ?? 255) / 255;
  // mask origin relative to the layer buffer
  const mx = (m.left ?? 0) + offX - layer.x, my = (m.top ?? 0) + offY - layer.y;
  const img = m.imageData;
  const mw = img?.width ?? 0, mh = img?.height ?? 0;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const lx = x - mx, ly = y - my;
      const inside = img && lx >= 0 && ly >= 0 && lx < mw && ly < mh;
      const v = inside ? img.data[(ly * mw + lx) * 4]! / 255 : def;
      const ai = (y * dw + x) * 4 + 3;
      px[ai] = Math.round(px[ai]! * v);
    }
  }
}
