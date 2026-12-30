/**
 * PSD export (Phase 9, first slice).
 *
 * Writes every layer as a real PSD layer: pixels, name, opacity, visibility,
 * blend mode and lock state, plus guides, resolution and a composite preview.
 * Nothing is silently flattened: anything the writer cannot carry across is
 * returned by `psdExportIssues` so the UI can tell the user before saving.
 */
import { writePsdUint8Array, type BlendMode as PsdBlendMode, type Layer as PsdLayer, type Psd } from 'ag-psd';
import type { PSDocument, LayerNode } from '../document/Document';
import type { BlendMode } from '../document/types';

const BLEND: Record<BlendMode, PsdBlendMode> = {
  normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten', 'color-dodge': 'color dodge', 'color-burn': 'color burn',
  difference: 'difference', exclusion: 'exclusion', 'soft-light': 'soft light', 'hard-light': 'hard light',
  hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};

/** PSD is limited to 30000 px per side; larger needs PSB. */
export const PSD_MAX_SIDE = 30000;

export interface PsdIssue {
  /** 'error' blocks the export, 'warning' is shown but the file is still written */
  level: 'error' | 'warning';
  message: string;
}

/** Everything that would be lost or changed by writing this document as PSD. */
export function psdExportIssues(doc: PSDocument): PsdIssue[] {
  const issues: PsdIssue[] = [];
  if (doc.width > PSD_MAX_SIDE || doc.height > PSD_MAX_SIDE) {
    issues.push({ level: 'error', message: `Document is ${doc.width}×${doc.height} px; PSD allows at most ${PSD_MAX_SIDE} px per side.` });
  }
  if (doc.colorMode !== 'RGB') issues.push({ level: 'error', message: `${doc.colorMode} documents cannot be saved as PSD yet (RGB only).` });
  if (doc.bitDepth !== 8) issues.push({ level: 'error', message: `${doc.bitDepth}-bit documents cannot be saved as PSD yet (8-bit only).` });
  for (const l of doc.layers) {
    // Defensive: future layer kinds (text, shape, adjustment, group) must be mapped explicitly.
    if (l.kind !== 'raster') issues.push({ level: 'error', message: `Layer "${l.name}" (${l.kind as string}) has no PSD mapping yet.` });
  }
  return issues;
}

/** The bottom layer outside any group ("Background", or "Paper" in a print layout): Photoshop's Background. */
export function isBackgroundLayer(doc: PSDocument, id: string): boolean {
  const b = doc.layers[0];
  return !!b && b.id === id && !b.groupId;
}

/** Build the ag-psd document. Layers are bottom → top in both models; groups become PSD groups. */
export function buildPsd(doc: PSDocument): Psd {
  // linked layers share a link-group number in the file
  const linkNo = new Map<string, number>();
  for (const l of doc.layers) if (l.linkId && !linkNo.has(l.linkId)) linkNo.set(l.linkId, linkNo.size + 1);
  /**
   * PhotoStudio's locked "Background" is written the way Photoshop keeps its own Background:
   * position and transparency locked, pixels still paintable. Writing Lock All instead made the
   * whole picture uneditable in Photoshop (and in PhotoStudio when the file was opened again).
   */
  const lockOf = (l: { id: string; locked: boolean }): PsdLayer['protected'] | undefined =>
    !l.locked ? undefined
    : isBackgroundLayer(doc, l.id) ? { transparency: true, position: true }
    : { transparency: true, composite: true, position: true, all: true };
  const toPsd = (nodes: LayerNode[]): PsdLayer[] => nodes.map((n): PsdLayer => {
    if (n.type === 'group') {
      const g = n.group;
      return {
        name: g.name, opacity: g.opacity, hidden: !g.visible, opened: !g.collapsed, blendMode: 'pass through',
        ...(g.locked ? { protected: { all: true } } : {}),
        children: toPsd(n.children),
      };
    }
    const l = n.layer;
    return {
      name: l.name,
      top: l.y, left: l.x, right: l.x + l.width, bottom: l.y + l.height,
      opacity: l.opacity,
      hidden: !l.visible,
      blendMode: BLEND[l.blendMode],
      ...(l.locked ? { protected: lockOf(l) } : {}),
      ...(l.linkId ? { linkGroup: linkNo.get(l.linkId)!, linkGroupEnabled: true } : {}),
      imageData: { data: new Uint8ClampedArray(l.pixels), width: l.width, height: l.height },
    };
  });
  const children = toPsd(doc.layerTree());

  return {
    width: doc.width,
    height: doc.height,
    channels: 4,
    bitsPerChannel: 8,
    children,
    imageData: { data: new Uint8ClampedArray(doc.composite()), width: doc.width, height: doc.height },
    imageResources: {
      resolutionInfo: {
        horizontalResolution: doc.resolution, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches',
        verticalResolution: doc.resolution, verticalResolutionUnit: 'PPI', heightUnit: 'Inches',
      },
      ...(doc.guides.length
        ? {
            gridAndGuidesInformation: {
              guides: doc.guides.map((g) => ({ location: g.position, direction: g.orientation === 'h' ? 'horizontal' as const : 'vertical' as const })),
            },
          }
        : {}),
    },
  };
}

/** Serialise to PSD bytes. Throws if `psdExportIssues` reports an error. */
export function exportPsdBytes(doc: PSDocument): Uint8Array {
  const errors = psdExportIssues(doc).filter((i) => i.level === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.message).join('\n'));
  // Keep every layer full-size and treat the bottom layer as a normal layer, so
  // layer bounds and the "Background" lock round-trip exactly.
  return writePsdUint8Array(buildPsd(doc), { trimImageData: false, noBackground: true });
}
