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

export interface RasterLayer {
  id: string;
  kind: 'raster';
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1
  blendMode: BlendMode;
  /** RGBA, width*height*4, same size as document in Phase 1 */
  pixels: Uint8ClampedArray;
  /** bumps on every pixel change so caches/thumbnails know to refresh */
  revision: number;
}

export type Layer = RasterLayer;

export interface LayerSnapshot {
  id: string;
  kind: Layer['kind'];
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  revision: number;
}

interface DocEvents extends Record<string, unknown> {
  changed: { reason: string };
  pixels: { layerId: string };
}

export class PSDocument {
  readonly id = uid('doc');
  readonly events = new Emitter<DocEvents>();
  readonly history = new History();
  name: string;
  readonly width: number;
  readonly height: number;
  resolution: number;
  colorMode: DocumentSpec['colorMode'];
  bitDepth: DocumentSpec['bitDepth'];
  filePath: string | null = null;
  dirty = false;

  layers: Layer[] = []; // bottom → top
  activeLayerId: string | null = null;
  guides: Guide[] = [];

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

  createRasterLayer(name: string): RasterLayer {
    return {
      id: uid('layer'),
      kind: 'raster',
      name,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      pixels: new Uint8ClampedArray(this.width * this.height * 4),
      revision: 0,
    };
  }

  getLayer(id: string): Layer | undefined {
    return this.layers.find((l) => l.id === id);
  }

  /** Mark the document as changed and notify subscribers. */
  touch(reason: string, pixelsChanged = false): void {
    if (pixelsChanged) this.compositeCache = null;
    if (reason !== 'view' && reason !== 'history') this.dirty = true;
    this.events.emit('changed', { reason });
  }

  invalidate(layerId: string): void {
    const l = this.getLayer(layerId);
    if (l) l.revision += 1;
    this.compositeCache = null;
    this.events.emit('pixels', { layerId });
    this.touch('pixels', true);
  }

  layerSnapshots(): LayerSnapshot[] {
    return this.layers.map(({ pixels: _p, ...rest }) => rest);
  }

  /** CPU reference compositor: Normal blend with per-layer opacity over transparency. */
  composite(): Uint8ClampedArray {
    if (this.compositeCache) return this.compositeCache;
    const out = new Uint8ClampedArray(this.width * this.height * 4);
    for (const layer of this.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      compositeNormal(out, layer.pixels, layer.opacity);
    }
    this.compositeCache = out;
    return out;
  }

  /** Composite a single pixel across visible layers (cheap; no full-frame work). */
  sampleComposite(x: number, y: number): [number, number, number, number] | null {
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= this.width || yi >= this.height) return null;
    if (this.compositeCache) {
      const i = (yi * this.width + xi) * 4, c = this.compositeCache;
      return [c[i]!, c[i + 1]!, c[i + 2]!, c[i + 3]!];
    }
    const px = new Uint8ClampedArray(4), src = new Uint8ClampedArray(4);
    const i = (yi * this.width + xi) * 4;
    for (const layer of this.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      src.set(layer.pixels.subarray(i, i + 4));
      compositeNormal(px, src, layer.opacity);
    }
    return [px[0]!, px[1]!, px[2]!, px[3]!];
  }

  /** Nearest-neighbour composited thumbnail (only samples the pixels it needs). */
  thumbnail(maxW: number, maxH: number): { width: number; height: number; data: Uint8ClampedArray } {
    const s = Math.min(maxW / this.width, maxH / this.height, 1);
    const w = Math.max(1, Math.round(this.width * s)), h = Math.max(1, Math.round(this.height * s));
    const out = new Uint8ClampedArray(w * h * 4);
    const src = new Uint8ClampedArray(4);
    const visible = this.layers.filter((l) => l.visible && l.opacity > 0);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(this.height - 1, Math.floor((y + 0.5) / s));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(this.width - 1, Math.floor((x + 0.5) / s));
        const si = (sy * this.width + sx) * 4, di = (y * w + x) * 4;
        const dst = out.subarray(di, di + 4);
        for (const l of visible) { src.set(l.pixels.subarray(si, si + 4)); compositeNormal(dst, src, l.opacity); }
      }
    }
    return { width: w, height: h, data: out };
  }

  /** Changes whenever anything affecting the composite changes. */
  compositeKey(): string {
    return this.layers.map((l) => `${l.id}:${l.revision}:${l.visible ? 1 : 0}:${l.opacity}`).join('|');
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
