/**
 * Document model. Pixel data lives here (typed arrays), never in React state.
 * The UI subscribes to the `changed` event and reads a lightweight snapshot.
 *
 * Phase 1 scope: 8-bit RGBA raster layers, Normal blending with opacity,
 * guides, and a CPU reference compositor (used by tests and the Info/Navigator
 * panels). Phase 2 replaces on-screen compositing with the tiled GPU renderer
 * but keeps this compositor as the correctness reference.
 */
import { Emitter } from '../util/Emitter';
import { uid } from '../util/id';
import type { BlendMode, DocumentSpec, Guide } from './types';
import { History } from '../history/History';
import type { Selection } from './selection';

let revisionCounter = 0;
/** Globally increasing revision numbers, so a restored layer never reuses a number a cache has seen. */
export function nextRevision(): number { return ++revisionCounter; }

export interface RasterLayer {
  id: string;
  kind: 'raster';
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1
  blendMode: BlendMode;
  /** Position of the pixel buffer's top-left corner in document pixels (may be negative). */
  x: number;
  y: number;
  /** Size of the pixel buffer. A layer can extend past the canvas; nothing outside is lost. */
  width: number;
  height: number;
  /** RGBA, width*height*4 */
  pixels: Uint8ClampedArray;
  /** bumps on every pixel change so caches/thumbnails know to refresh */
  revision: number;
  /** innermost layer group this layer is in (see `PSDocument.groups`); layers of a group sit next to each other */
  groupId?: string;
  /** layers with the same link id move and transform together */
  linkId?: string;
}

export type Layer = RasterLayer;

/**
 * A layer group (folder). Groups hold no pixels: a layer belongs to a group through its `groupId`,
 * and groups nest through `parentId`. A group with no layers is not shown or saved.
 */
export interface LayerGroup {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1, applied to the group's composited contents
  /** closed in the Layers panel */
  collapsed: boolean;
  parentId?: string;
}

/** The layer stack as a tree, bottom → top (built from the flat `layers` list). */
export type LayerNode =
  | { type: 'layer'; layer: RasterLayer }
  | { type: 'group'; group: LayerGroup; children: LayerNode[] };

export interface LayerSnapshot {
  id: string;
  kind: Layer['kind'];
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  x: number;
  y: number;
  width: number;
  height: number;
  revision: number;
  groupId?: string;
  linkId?: string;
}

export interface Rect { x: number; y: number; width: number; height: number }

interface DocEvents extends Record<string, unknown> {
  changed: { reason: string };
  pixels: { layerId: string };
}

export class PSDocument {
  readonly id = uid('doc');
  readonly events = new Emitter<DocEvents>();
  readonly history = new History();
  name: string;
  /** canvas size in px; changes only through history (Image Size, Canvas Size, Crop, Rotate) */
  width: number;
  height: number;
  resolution: number;
  colorMode: DocumentSpec['colorMode'];
  bitDepth: DocumentSpec['bitDepth'];
  filePath: string | null = null;
  dirty = false;

  layers: Layer[] = []; // bottom → top
  activeLayerId: string | null = null;
  /** layers selected together in the Layers panel; only counts while it includes the active layer */
  selectedLayerIds: string[] = [];
  /** set while a group row (rather than a layer) is the one picked in the Layers panel */
  activeGroupId: string | null = null;
  groups: LayerGroup[] = [];
  guides: Guide[] = [];
  /** current pixel selection (null = none); replaced, never mutated */
  selection: Selection | null = null;
  /** last selection before Deselect, for Select › Reselect */
  lastSelection: Selection | null = null;

  private compositeCache: Uint8ClampedArray | null = null;

  constructor(spec: DocumentSpec) {
    if (!Number.isInteger(spec.width) || !Number.isInteger(spec.height) || spec.width < 1 || spec.height < 1) {
      throw new Error(`Invalid document size ${spec.width}×${spec.height}`);
    }
    if (spec.width * spec.height > 30000 * 30000) throw new Error('Document exceeds the 30000×30000 px limit');
    this.name = spec.name;
    this.width = spec.width;
    this.height = spec.height;
    this.resolution = spec.resolution;
    this.colorMode = spec.colorMode;
    this.bitDepth = spec.bitDepth;

    const bg = this.createRasterLayer(spec.background === 'transparent' ? 'Layer 1' : 'Background');
    if (spec.background !== 'transparent') {
      const c =
        spec.background === 'white' ? { r: 255, g: 255, b: 255 }
        : spec.background === 'black' ? { r: 0, g: 0, b: 0 }
        : spec.backgroundColor ?? { r: 255, g: 255, b: 255 };
      fillRGBA(bg.pixels, c.r, c.g, c.b, 255);
      bg.locked = true;
    }
    this.layers.push(bg);
    this.activeLayerId = bg.id;
    this.history.onChange(() => this.touch('history'));
  }

  /** New empty layer; covers the canvas unless `rect` gives its own bounds. */
  createRasterLayer(name: string, rect?: Rect): RasterLayer {
    const r = rect ?? { x: 0, y: 0, width: this.width, height: this.height };
    if (r.width < 1 || r.height < 1 || r.width > 30000 || r.height > 30000) throw new Error(`Invalid layer size ${r.width}×${r.height}`);
    return {
      id: uid('layer'),
      kind: 'raster',
      name,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      x: r.x, y: r.y, width: r.width, height: r.height,
      pixels: new Uint8ClampedArray(r.width * r.height * 4),
      revision: 0,
    };
  }

  getLayer(id: string): Layer | undefined {
    return this.layers.find((l) => l.id === id);
  }

  getGroup(id: string | undefined | null): LayerGroup | undefined {
    return id ? this.groups.find((g) => g.id === id) : undefined;
  }

  /** The selected layers, bottom → top. Falls back to the active layer alone. */
  selectedLayers(): Layer[] {
    const active = this.activeLayerId;
    if (!active) return [];
    const ids = new Set(this.selectedLayerIds);
    if (!ids.has(active)) ids.clear();
    ids.add(active);
    return this.layers.filter((l) => ids.has(l.id));
  }

  /** Groups from the innermost (the layer's own) outwards. */
  groupChain(layerOrGroupId: string | undefined): LayerGroup[] {
    const out: LayerGroup[] = [];
    let g = this.getGroup(layerOrGroupId);
    while (g && !out.includes(g)) { out.push(g); g = this.getGroup(g.parentId); }
    return out;
  }

  /** Visible itself and in every group around it. */
  isLayerShown(l: Layer): boolean {
    return l.visible && this.groupChain(l.groupId).every((g) => g.visible);
  }

  /** Locked itself or through a group around it. */
  isLayerLocked(l: Layer): boolean {
    return l.locked || this.groupChain(l.groupId).some((g) => g.locked);
  }

  /** Layers inside a group, including those in groups nested in it (bottom → top). */
  groupLayers(groupId: string): Layer[] {
    return this.layers.filter((l) => this.groupChain(l.groupId).some((g) => g.id === groupId));
  }

  /**
   * The stack as a tree of groups and layers, bottom → top. A group sits where its lowest layer is;
   * the commands keep each group's layers next to each other, so this matches the flat order.
   */
  layerTree(): LayerNode[] {
    const root: LayerNode[] = [];
    const nodes = new Map<string, { type: 'group'; group: LayerGroup; children: LayerNode[] }>();
    for (const layer of this.layers) {
      const chain = this.groupChain(layer.groupId).reverse(); // outermost first
      let container = root;
      for (const g of chain) {
        let node = nodes.get(g.id);
        if (!node) { node = { type: 'group', group: g, children: [] }; nodes.set(g.id, node); container.push(node); }
        container = node.children;
      }
      container.push({ type: 'layer', layer });
    }
    return root;
  }
  /** Mark the document as changed and notify subscribers. */
  touch(reason: string, pixelsChanged = false): void {
    if (pixelsChanged) this.compositeCache = null;
    if (reason !== 'view' && reason !== 'history') this.dirty = true;
    this.events.emit('changed', { reason });
  }

  invalidate(layerId: string): void {
    const l = this.getLayer(layerId);
    if (l) l.revision = nextRevision();
    this.compositeCache = null;
    this.events.emit('pixels', { layerId });
    this.touch('pixels', true);
  }

  layerSnapshots(): LayerSnapshot[] {
    return this.layers.map(({ pixels: _p, ...rest }) => rest);
  }

  /**
   * CPU reference compositor: Normal blend with per-layer opacity over transparency.
   * A group at full opacity blends its layers straight through; a group below 100 % is
   * composited on its own first and then blended at the group's opacity, as in Photoshop.
   */
  composite(): Uint8ClampedArray {
    if (this.compositeCache) return this.compositeCache;
    const out = new Uint8ClampedArray(this.width * this.height * 4);
    const run = (nodes: LayerNode[], dst: Uint8ClampedArray) => {
      for (const n of nodes) {
        if (n.type === 'layer') {
          if (n.layer.visible && n.layer.opacity > 0) compositeLayer(dst, this.width, this.height, n.layer);
        } else if (n.group.visible && n.group.opacity > 0) {
          if (n.group.opacity >= 1) { run(n.children, dst); continue; }
          const tmp = new Uint8ClampedArray(dst.length);
          run(n.children, tmp);
          compositeNormal(dst, tmp, n.group.opacity);
        }
      }
    };
    run(this.layerTree(), out);
    this.compositeCache = out;
    return out;
  }

  /** Composite one document pixel through the layer tree into `dst` (4 bytes). */
  private samplePixel(tree: LayerNode[], xi: number, yi: number, dst: Uint8ClampedArray): void {
    for (const n of tree) {
      if (n.type === 'layer') {
        const l = n.layer;
        if (!l.visible || l.opacity <= 0) continue;
        const lx = xi - l.x, ly = yi - l.y;
        if (lx < 0 || ly < 0 || lx >= l.width || ly >= l.height) continue;
        const i = (ly * l.width + lx) * 4;
        compositeNormal(dst, l.pixels.subarray(i, i + 4), l.opacity);
      } else if (n.group.visible && n.group.opacity > 0) {
        if (n.group.opacity >= 1) { this.samplePixel(n.children, xi, yi, dst); continue; }
        const tmp = new Uint8ClampedArray(4);
        this.samplePixel(n.children, xi, yi, tmp);
        compositeNormal(dst, tmp, n.group.opacity);
      }
    }
  }

  /** Composite a single pixel across visible layers (cheap; no full-frame work). */
  sampleComposite(x: number, y: number): [number, number, number, number] | null {
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= this.width || yi >= this.height) return null;
    if (this.compositeCache) {
      const i = (yi * this.width + xi) * 4, c = this.compositeCache;
      return [c[i]!, c[i + 1]!, c[i + 2]!, c[i + 3]!];
    }
    const px = new Uint8ClampedArray(4);
    this.samplePixel(this.layerTree(), xi, yi, px);
    return [px[0]!, px[1]!, px[2]!, px[3]!];
  }

  /** Nearest-neighbour composited thumbnail (only samples the pixels it needs). */
  thumbnail(maxW: number, maxH: number): { width: number; height: number; data: Uint8ClampedArray } {
    const s = Math.min(maxW / this.width, maxH / this.height, 1);
    const w = Math.max(1, Math.round(this.width * s)), h = Math.max(1, Math.round(this.height * s));
    const out = new Uint8ClampedArray(w * h * 4);
    const tree = this.layerTree();
    for (let y = 0; y < h; y++) {
      const sy = Math.min(this.height - 1, Math.floor((y + 0.5) / s));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(this.width - 1, Math.floor((x + 0.5) / s));
        const di = (y * w + x) * 4;
        this.samplePixel(tree, sx, sy, out.subarray(di, di + 4));
      }
    }
    return { width: w, height: h, data: out };
  }

  /** Changes whenever anything affecting the composite changes. */
  compositeKey(): string {
    return this.layers.map((l) => `${l.id}:${l.revision}:${l.visible ? 1 : 0}:${l.opacity}:${l.x},${l.y}:${l.groupId ?? ''}`).join('|')
      + '#' + this.groups.map((g) => `${g.id}:${g.visible ? 1 : 0}:${g.opacity}:${g.parentId ?? ''}`).join('|');
  }

  /** Approximate memory held by layer buffers (bytes). */
  memoryBytes(): number {
    return this.layers.reduce((s, l) => s + l.pixels.byteLength, 0);
  }
}

export function fillRGBA(buf: Uint8ClampedArray, r: number, g: number, b: number, a: number): void {
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = a;
  }
}

/** Composite one layer (at its own position) into a document-sized buffer, clipped to the canvas. */
export function compositeLayer(out: Uint8ClampedArray, dw: number, dh: number, l: RasterLayer): void {
  const x0 = Math.max(0, l.x), x1 = Math.min(dw, l.x + l.width);
  const y0 = Math.max(0, l.y), y1 = Math.min(dh, l.y + l.height);
  if (x1 <= x0 || y1 <= y0) return;
  for (let y = y0; y < y1; y++) {
    const di = (y * dw + x0) * 4, si = ((y - l.y) * l.width + (x0 - l.x)) * 4, n = (x1 - x0) * 4;
    compositeNormal(out.subarray(di, di + n), l.pixels.subarray(si, si + n), l.opacity);
  }
}

/** Bounds of the layer's non-transparent pixels in document coordinates, or null if it is empty. */
export function layerContentBounds(l: RasterLayer): Rect | null {
  const { width: w, height: h, pixels: p } = l;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    let first = -1, last = -1;
    for (let x = 0; x < w; x++) if (p[row + x * 4 + 3]! > 0) { first = x; break; }
    if (first < 0) continue;
    for (let x = w - 1; x >= first; x--) if (p[row + x * 4 + 3]! > 0) { last = x; break; }
    if (y < minY) minY = y;
    maxY = y;
    if (first < minX) minX = first;
    if (last > maxX) maxX = last;
  }
  if (maxY < 0) return null;
  return { x: l.x + minX, y: l.y + minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Porter-Duff source-over with straight (non-premultiplied) alpha. */
export function compositeNormal(dst: Uint8ClampedArray, src: Uint8ClampedArray, opacity: number): void {
  for (let i = 0; i < dst.length; i += 4) {
    const sa = (src[i + 3]! / 255) * opacity;
    if (sa <= 0) continue;
    const da = dst[i + 3]! / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) continue;
    for (let c = 0; c < 3; c++) {
      dst[i + c] = (src[i + c]! * sa + dst[i + c]! * da * (1 - sa)) / oa;
    }
    dst[i + 3] = oa * 255;
  }
}
